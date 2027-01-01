import { isIP } from 'node:net';
import { matchesDomainRule } from '@wbfm/shared/schemas';
import { isEnvFlagOn } from '@wbfm/config';

/** v2.13 M5：隔离网页 URL / 域名 / 私网边界（纯函数，desktop 与测试共用） */

export interface BrowserDomainRules {
  allow: string[];
  deny: string[];
}

/** 隔离浏览器私网放行：仅当显式设置 WBFM_FETCH_ALLOW_PRIVATE=1（E2E/本地夹具）时允许；默认 fail-closed */
export interface BrowserUrlOptions {
  allowPrivate?: boolean;
}

/** E2E/本地夹具放行开关与 fetch 工具共用同一环境变量；生产默认关闭 */
export function isPrivateBrowserFetchAllowed(): boolean {
  return isEnvFlagOn('fetchAllowPrivate');
}

type BrowserUrlCheck =
  | { allowed: true; url: URL; domain: string }
  | { allowed: false; reason: 'URL_REJECTED' | 'NAVIGATION_BLOCKED'; domain?: string };

/** 必拦 IPv4 段（与 core ssrf-guard 口径一致：回环/私网/链路本地/元数据/保留/多播） */
const BLOCKED_V4_CIDRS: ReadonlyArray<readonly [string, number]> = [
  ['0.0.0.0', 8],
  ['10.0.0.0', 8],
  ['100.64.0.0', 10],
  ['127.0.0.0', 8],
  ['169.254.0.0', 16],
  ['172.16.0.0', 12],
  ['192.0.0.0', 24],
  ['192.0.2.0', 24],
  ['192.88.99.0', 24],
  ['192.168.0.0', 16],
  ['198.18.0.0', 15],
  ['198.51.100.0', 24],
  ['203.0.113.0', 24],
  ['224.0.0.0', 4],
  ['240.0.0.0', 4],
];

function ipv4ToInt(ip: string): number | null {
  const parts = ip.split('.');
  if (parts.length !== 4) return null;
  let value = 0;
  for (const part of parts) {
    if (!/^\d{1,3}$/.test(part)) return null;
    const octet = Number(part);
    if (octet > 255) return null;
    value = value * 256 + octet;
  }
  return value >>> 0;
}

function isBlockedIpv4(ip: string): boolean {
  const value = ipv4ToInt(ip);
  if (value === null) return true;
  for (const [base, bits] of BLOCKED_V4_CIDRS) {
    const baseInt = ipv4ToInt(base);
    if (baseInt === null) continue;
    const mask = bits === 0 ? 0 : (0xffffffff << (32 - bits)) >>> 0;
    if ((value & mask) === (baseInt & mask)) return true;
  }
  return false;
}

/** 展开 IPv6 为 16 字节；支持 :: 与尾部 IPv4（URL 规范化后的 ::ffff:7f00:1 走前一条） */
function parseIpv6(input: string): number[] | null {
  let value = input.toLowerCase();
  const v4Tail = value.match(/(?:^|:)((?:\d{1,3}\.){3}\d{1,3})$/);
  if (v4Tail) {
    const v4 = ipv4ToInt(v4Tail[1]!);
    if (v4 === null) return null;
    const high = ((v4 >>> 16) & 0xffff).toString(16);
    const low = (v4 & 0xffff).toString(16);
    value = value.replace(v4Tail[0]!, `:${high}:${low}`);
  }
  const doubleColon = value.indexOf('::');
  let groups: string[];
  if (doubleColon !== -1) {
    const [head = '', tail = ''] = value.split('::');
    const headParts = head ? head.split(':') : [];
    const tailParts = tail ? tail.split(':') : [];
    const missing = 8 - headParts.length - tailParts.length;
    if (missing < 0) return null;
    groups = [...headParts, ...(Array(missing).fill('0') as string[]), ...tailParts];
  } else {
    groups = value.split(':');
  }
  if (groups.length !== 8) return null;
  const bytes: number[] = [];
  for (const group of groups) {
    if (!/^[0-9a-f]{1,4}$/.test(group)) return null;
    const n = parseInt(group, 16);
    bytes.push((n >>> 8) & 0xff, n & 0xff);
  }
  return bytes;
}

function isBlockedIpv6(bytes: number[]): boolean {
  if (bytes.every((b) => b === 0)) return true; // ::
  if (bytes.slice(0, 15).every((b) => b === 0) && bytes[15] === 1) return true; // ::1
  const first = bytes[0]!;
  if ((first & 0xfe) === 0xfc) return true; // fc00::/7 唯一本地
  if (first === 0xfe && (bytes[1]! & 0xc0) === 0x80) return true; // fe80::/10 链路本地
  if (first === 0xff) return true; // 多播
  // ::ffff:0:0/96 IPv4 映射：按内嵌 IPv4 判定（URL 会把 ::ffff:127.0.0.1 规范化为 [::ffff:7f00:1]）
  if (bytes.slice(0, 10).every((b) => b === 0) && bytes[10] === 0xff && bytes[11] === 0xff) {
    return isBlockedIpv4(`${bytes[12]}.${bytes[13]}.${bytes[14]}.${bytes[15]}`);
  }
  return false;
}

export function isPrivateHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  const version = isIP(host);
  if (version === 4) return isBlockedIpv4(host);
  if (version === 6) {
    const bytes = parseIpv6(host);
    return bytes ? isBlockedIpv6(bytes) : true;
  }
  // 含冒号但无法解析的 IPv6 形态一律按内网处理（fail-closed）
  if (host.includes(':')) return true;
  return false;
}

/** 协议 + 私网字面量 + 域名 allow/deny（deny 优先）；allowPrivate 仅用于 E2E 显式放行 */
export function evaluateBrowserUrl(
  raw: string,
  rules: BrowserDomainRules,
  options: BrowserUrlOptions = {},
): BrowserUrlCheck {
  let url: URL;
  try {
    url = new URL(raw);
  } catch {
    return { allowed: false, reason: 'URL_REJECTED' };
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    return { allowed: false, reason: 'URL_REJECTED' };
  }
  // v7.38 P0-4：拒绝 URL 内嵌凭据（user:pass@host），避免凭据进入导航/历史语义
  if (url.username || url.password) {
    return { allowed: false, reason: 'URL_REJECTED' };
  }
  const domain = url.hostname.toLowerCase();
  if (!domain || (!options.allowPrivate && isPrivateHost(domain))) {
    return { allowed: false, reason: 'NAVIGATION_BLOCKED', domain };
  }
  if (rules.deny.some((rule) => matchesDomainRule(rule, domain))) {
    return { allowed: false, reason: 'NAVIGATION_BLOCKED', domain };
  }
  if (rules.allow.length > 0 && !rules.allow.some((rule) => matchesDomainRule(rule, domain))) {
    return { allowed: false, reason: 'NAVIGATION_BLOCKED', domain };
  }
  return { allowed: true, url, domain };
}

/** v7.70：域名 DNS 解析器（浏览器会话注入 node:dns lookup；测试注入桩） */
export type HostAddressResolver = (hostname: string) => Promise<readonly string[]>;

export type BrowserUrlBlocked = { reason: 'URL_REJECTED' | 'NAVIGATION_BLOCKED'; domain?: string };

function isBlockedResolvedAddress(address: string, allowPrivate: boolean): boolean {
  const host = address.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (isIP(host) === 0) return true; // 非 IP 解析结果一律按不可信处理（fail-closed）
  return allowPrivate ? false : isPrivateHost(host);
}

/**
 * v7.70：字面量规则之上追加 DNS 解析级复核，拦截解析到回环/私网/映射地址的域名
 * （防 `localtest.me` 一类域名与 DNS rebinding 首跳绕过）。解析失败/空结果/非 IP 均 fail-closed。
 */
export async function evaluateBrowserUrlWithDns(
  raw: string,
  rules: BrowserDomainRules,
  resolve: HostAddressResolver,
  options: BrowserUrlOptions = {},
): Promise<BrowserUrlCheck> {
  const check = evaluateBrowserUrl(raw, rules, options);
  if (!check.allowed) return check;
  const host = check.url.hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  if (isIP(host) !== 0) return check; // 字面量 IP 已由 evaluateBrowserUrl 拦截，无需 DNS
  let addresses: readonly string[];
  try {
    addresses = await resolve(host);
  } catch {
    return { allowed: false, reason: 'NAVIGATION_BLOCKED', domain: check.domain };
  }
  const allowPrivate = options.allowPrivate === true;
  if (addresses.length === 0 || addresses.some((item) => isBlockedResolvedAddress(item, allowPrivate))) {
    return { allowed: false, reason: 'NAVIGATION_BLOCKED', domain: check.domain };
  }
  return check;
}

export interface BrowserRequestSessionLike {
  webRequest: {
    onBeforeRequest(
      filter: { urls: string[]; types: ['mainFrame'] },
      listener: (
        details: { url: string },
        callback: (response: { cancel?: boolean }) => void,
      ) => void,
    ): void;
  };
}

/**
 * v7.70：给隔离浏览器会话挂主框架请求 DNS 守卫。
 * Electron webRequest 会在初始导航与每次重定向上触发 onBeforeRequest，
 * 异步解析未通过时 cancel 并记录 blocked，交由 loadBrowserSessionUrl 映射错误。
 */
export function attachBrowserDnsRequestGuard(
  ses: BrowserRequestSessionLike,
  rules: BrowserDomainRules,
  onBlocked: (blocked: BrowserUrlBlocked) => void,
  resolve: HostAddressResolver,
  options: BrowserUrlOptions = {},
): void {
  ses.webRequest.onBeforeRequest(
    { urls: ['http://*/*', 'https://*/*'], types: ['mainFrame'] },
    (details, callback) => {
      void evaluateBrowserUrlWithDns(details.url, rules, resolve, options)
        .then((check) => {
          if (check.allowed) {
            callback({});
            return;
          }
          onBlocked({ reason: check.reason, ...(check.domain ? { domain: check.domain } : {}) });
          callback({ cancel: true });
        })
        .catch(() => callback({ cancel: true }));
    },
  );
}

/** v7.38 P0-4：密码/支付/验证码等敏感字段（观察遮罩 + 拒绝写入共用同一清单）。 */
export const SENSITIVE_AUTOCOMPLETE_PATTERN =
  /(?:^|\s)(?:current-password|new-password|one-time-code|cc-number|cc-name|cc-exp|cc-exp-month|cc-exp-year|cc-csc|cc-type)(?:\s|$)/i;
export const SENSITIVE_FIELD_NAME_PATTERN =
  /password|passwd|passcode|pwd|cvv2?|cvc|card.?number|credit.?card|ssn|social.?security|one.?time.?code|verification.?code|otp/i;
export const SENSITIVE_FIELD_MASK = '[已遮罩]';

export function isSensitiveFieldDescriptor(input: {
  tagName: string;
  type?: string;
  autocomplete?: string;
  name?: string;
  id?: string;
}): boolean {
  if (input.tagName.toUpperCase() !== 'INPUT') return false;
  if ((input.type ?? '').toLowerCase() === 'password') return true;
  if (SENSITIVE_AUTOCOMPLETE_PATTERN.test(input.autocomplete ?? '')) return true;
  return SENSITIVE_FIELD_NAME_PATTERN.test(`${input.name ?? ''} ${input.id ?? ''}`);
}
