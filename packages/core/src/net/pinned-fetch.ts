import type { LookupFunction } from 'node:net';
import { Agent } from 'undici';
import {
  assertSafeUrlLiteral,
  ipv4ToInt,
  isBlockedIp,
  isPrivateFetchAllowed,
  resolveAndAssertHost,
  SsrfBlockedError,
  type ResolvedHost,
} from '../tools/ssrf-guard';

/**
 * v7.70 SEC-05：连接级 DNS pin。
 *
 * 先把目标域名解析并校验为公网地址，再把同一批地址写入自定义 Agent 的 lookup；
 * socket 连接只使用 lookup 返回的已校验 IP，不在连接阶段二次解析，从而关闭
 * “校验时公网、连接时回环/内网”的 DNS rebinding TOCTOU 窗口。
 *
 * - 默认仍使用全局 fetch（保留上层 MSW/stub 与响应解压能力），仅注入 dispatcher；
 * - 重定向默认逐跳重新校验并重新 pin；redirect:'manual' 时原样返回 3xx；
 * - 仅显式 allowPrivate（自建 SearXNG / WBFM_FETCH_ALLOW_PRIVATE 验收夹具）跳过私网拦截。
 */

export interface PinnedFetchOptions {
  /** 显式允许回环/内网目标；仅用于已授权的自建搜索实例或验收夹具 */
  allowPrivate?: boolean;
  /** 测试注入：替换 DNS 解析（返回的地址仍会在连接前复检并固定） */
  resolveHost?: (hostname: string) => Promise<ResolvedHost[]>;
}

const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);
const MAX_REDIRECTS = 3;
const MAX_PINNED_HOSTS = 256;

function normalizeHostname(hostname: string): string {
  return hostname.replace(/^\[|\]$/g, '').toLowerCase();
}

function isIpLiteral(hostname: string): boolean {
  return ipv4ToInt(hostname) !== null || hostname.includes(':');
}

function stripBodyHeaders(headers: RequestInit['headers']): RequestInit['headers'] {
  if (!headers) return headers;
  if (headers instanceof Headers) {
    const next = new Headers(headers);
    next.delete('content-type');
    next.delete('content-length');
    return next;
  }
  if (Array.isArray(headers)) {
    return headers.filter(([key]) => !/^content-(?:type|length)$/i.test(key));
  }
  return Object.fromEntries(
    Object.entries(headers).filter(([key]) => !/^content-(?:type|length)$/i.test(key)),
  );
}

export function createPinnedFetch(options: PinnedFetchOptions = {}): typeof fetch {
  const allowPrivate = options.allowPrivate ?? isPrivateFetchAllowed();
  const resolveHost =
    options.resolveHost ?? ((hostname: string) => resolveAndAssertHost(hostname, { allowPrivate }));
  /** hostname → 已校验地址（仅本次 fetch 连接层 lookup 可读） */
  const pinnedByHost = new Map<string, ResolvedHost[]>();

  const lookup = ((hostname: string, lookupOptions: { all?: boolean }, callback: (...args: unknown[]) => void) => {
    const records = pinnedByHost.get(normalizeHostname(hostname));
    if (!records || records.length === 0) {
      const error = Object.assign(new Error(`DNS 结果未固定：${hostname}`), { code: 'ENOTFOUND' });
      callback(error, '', 4);
      return;
    }
    if (lookupOptions?.all) {
      callback(null, records.map((record) => ({ address: record.address, family: record.family })));
      return;
    }
    const first = records[0]!;
    callback(null, first.address, first.family);
  }) as unknown as LookupFunction;

  const agent = new Agent({
    connect: { lookup },
    keepAliveTimeout: 1_000,
    keepAliveMaxTimeout: 10_000,
  });

  const pinTarget = async (url: URL): Promise<boolean> => {
    assertSafeUrlLiteral(url.toString(), { allowPrivate });
    const host = normalizeHostname(url.hostname);
    if (isIpLiteral(host)) {
      pinnedByHost.delete(host);
      return false;
    }
    const records = await resolveHost(host);
    if (records.length === 0) {
      pinnedByHost.delete(host);
      if (!allowPrivate) throw new SsrfBlockedError(`域名解析无结果：${host}`);
      // 验收/内网模式解析失败时退回系统解析，保持既有放行行为
      return false;
    }
    if (!allowPrivate) {
      for (const record of records) {
        const check = isBlockedIp(record.address);
        if (check.blocked) {
          throw new SsrfBlockedError(
            check.reason ?? `域名解析到内网地址：${record.address}`,
          );
        }
      }
    }
    if (!pinnedByHost.has(host) && pinnedByHost.size >= MAX_PINNED_HOSTS) {
      const oldest = pinnedByHost.keys().next().value;
      if (oldest !== undefined) pinnedByHost.delete(oldest);
    }
    pinnedByHost.set(host, records);
    return true;
  };

  const pinnedFetch = async (
    input: Parameters<typeof fetch>[0],
    init: RequestInit = {},
  ): Promise<Response> => {
    let currentUrl = new URL(
      typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url,
    );
    let method = (init.method ?? 'GET').toUpperCase();
    let body = init.body;
    let headers = init.headers;
    const redirectMode = init.redirect ?? 'follow';
    const baseInit: RequestInit = { ...init };
    delete baseInit.body;
    delete baseInit.method;
    delete baseInit.headers;

    for (let hop = 0; hop <= MAX_REDIRECTS; hop += 1) {
      const usePinnedLookup = await pinTarget(currentUrl);
      const requestInit: Omit<RequestInit, 'dispatcher'> & { dispatcher?: unknown } = {
        ...baseInit,
        method,
        redirect: 'manual',
      };
      if (body !== undefined) requestInit.body = body;
      if (headers !== undefined) requestInit.headers = headers;
      if (usePinnedLookup) requestInit.dispatcher = agent;
      const response = await fetch(currentUrl.toString(), requestInit as RequestInit);
      if (redirectMode === 'manual' || !REDIRECT_STATUSES.has(response.status)) {
        return response;
      }
      await response.body?.cancel().catch(() => { /* 忽略重定向响应体取消失败 */ });
      if (redirectMode === 'error') throw new Error('重定向被禁止');
      if (hop === MAX_REDIRECTS) throw new Error('重定向超过 3 跳');
      const location = response.headers.get('location');
      if (!location) throw new Error('重定向响应缺少 Location');
      currentUrl = new URL(location, currentUrl);
      if (
        response.status === 303 ||
        ((response.status === 301 || response.status === 302) && method !== 'GET' && method !== 'HEAD')
      ) {
        method = 'GET';
        body = undefined;
        headers = stripBodyHeaders(headers);
      }
    }
    throw new Error('重定向超过 3 跳');
  };

  return pinnedFetch as typeof fetch;
}
