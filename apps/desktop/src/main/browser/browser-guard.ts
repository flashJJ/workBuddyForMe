import { matchesDomainRule } from '@wbfm/shared/schemas';

/** v2.13 M5：隔离网页 URL / 域名 / 私网边界（纯函数，desktop 与测试共用） */

export interface BrowserDomainRules {
  allow: string[];
  deny: string[];
}

type BrowserUrlCheck =
  | { allowed: true; url: URL; domain: string }
  | { allowed: false; reason: 'URL_REJECTED' | 'NAVIGATION_BLOCKED'; domain?: string };

const PRIVATE_HOST_PATTERN =
  /^(localhost|127\.|0\.0\.0\.0|10\.|172\.(1[6-9]|2\d|3[01])\.|192\.168\.|169\.254\.|::1$|\[::1\]|fc00|fd00|fe80|::ffff:127\.)/i;

export function isPrivateHost(hostname: string): boolean {
  const host = hostname.trim().toLowerCase().replace(/^\[|\]$/g, '');
  return PRIVATE_HOST_PATTERN.test(host);
}

/** 协议 + 私网字面量 + 域名 allow/deny（deny 优先） */
export function evaluateBrowserUrl(raw: string, rules: BrowserDomainRules): BrowserUrlCheck {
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
  if (!domain || isPrivateHost(domain)) {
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
