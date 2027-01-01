import { createPinnedFetch } from '../../net/pinned-fetch';
import { isBlockedIp } from '../../tools/ssrf-guard';

/**
 * v7.70 SEC-05：MCP OAuth 出站策略。
 * 仅当 MCP 服务器本身是本地/内网时，才允许回环或同 host 的 OAuth 端点绕过私网拦截；
 * 实际连接统一走 pinned fetch（连接级 DNS 固定），发现/注册/令牌交换/刷新都不得直接 fetch。
 */

const publicOAuthFetch = createPinnedFetch({ allowPrivate: false });
const localOAuthFetch = createPinnedFetch({ allowPrivate: true });

export interface OAuthFetchOverrides {
  publicFetch?: typeof fetch;
  localFetch?: typeof fetch;
}

export function normalizeOAuthHost(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').toLowerCase();
}

function isLoopbackHost(host: string): boolean {
  if (host === 'localhost' || host.endsWith('.localhost')) return true;
  if (host === '::1') return true;
  if (/^127\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.test(host)) {
    return host.split('.').slice(1).every((part) => Number(part) <= 255);
  }
  return false;
}

export function isOAuthLocalHost(hostname: string): boolean {
  const host = normalizeOAuthHost(hostname);
  if (isLoopbackHost(host)) return true;
  // IP 字面量命中内网段也视为本机/内网环境，允许 http 便于本地开发
  const literal = /^[\d.]+$/.test(host) || host.includes(':');
  return literal && isBlockedIp(host).blocked;
}

/** 从 MCP 服务器 URL 推导本地放行 host；非法/公网 URL 返回 null（严格公网策略） */
export function oauthAllowLocalHost(mcpServerUrl: string): string | null {
  try {
    const url = new URL(mcpServerUrl);
    return isOAuthLocalHost(url.hostname) ? normalizeOAuthHost(url.hostname) : null;
  } catch {
    return null;
  }
}

/** 某 OAuth 端点是否属于已授权本地放行范围（回环或与 MCP 服务器同 host） */
export function isOAuthLocalAllowed(rawUrl: string, allowLocalHost: string | null): boolean {
  if (allowLocalHost === null) return false;
  try {
    const host = normalizeOAuthHost(new URL(rawUrl).hostname);
    return isLoopbackHost(host) || host === allowLocalHost;
  } catch {
    return false;
  }
}

function inputUrl(input: Parameters<typeof fetch>[0]): string {
  if (typeof input === 'string') return input;
  if (input instanceof URL) return input.toString();
  return (input as { url?: string }).url ?? '';
}

/**
 * 按端点host选择 strict（公网）或 localAllowed（允许回环/同 host）的 pinned fetch。
 * 测试可传 overrides 验证策略路由；生产使用模块级 pinned fetch。
 */
export function createOAuthFetch(
  allowLocalHost: string | null,
  overrides: OAuthFetchOverrides = {},
): typeof fetch {
  const publicFetch = overrides.publicFetch ?? publicOAuthFetch;
  const localFetch = overrides.localFetch ?? localOAuthFetch;
  return ((input: Parameters<typeof fetch>[0], init?: RequestInit) => {
    const selected = isOAuthLocalAllowed(inputUrl(input), allowLocalHost)
      ? localFetch
      : publicFetch;
    return selected(input, init);
  }) as typeof fetch;
}
