import { ApiError } from '@wbfm/shared/errors';

/**
 * v7.70 SEC-01：内部 API 的浏览器信任边界。
 *
 * 仅绑 127.0.0.1 不能阻止浏览器里的恶意网页：
 * - 跨站简单 POST 可改本地状态（CSRF）；
 * - DNS rebinding 下攻击者页面与 127.0.0.1 同源，可读写全部响应。
 *
 * 本模块由 defineRoute 统一调用，提供：
 * 1. 存在 Host 时必须是本机（127.0.0.1 / localhost / [::1]）；
 * 2. 存在 Origin 时必须与请求 Host 同源且为本机；
 * 3. Sec-Fetch-Site 只允许 same-origin / none；
 * 4. 所有条件都满足才交给 token guard 与业务 handler。
 *
 * 非浏览器本机客户端（curl / 测试）通常不带 Origin；只要 Host 是本机仍可调用，
 * 托管模式的令牌校验继续由 assertToken 负责。
 */

const LOOPBACK_HOSTNAMES = new Set(['127.0.0.1', 'localhost', '::1']);

function forbidden(message: string): ApiError {
  return new ApiError('FORBIDDEN', message);
}

function hostnameOf(value: string): string | null {
  try {
    return new URL(`http://${value}`).hostname.toLowerCase().replace(/^\[|\]$/g, '');
  } catch {
    return null;
  }
}

export function isLoopbackHostname(hostname: string): boolean {
  return LOOPBACK_HOSTNAMES.has(hostname.toLowerCase().replace(/^\[|\]$/g, ''));
}

export function assertRequestBoundary(request: Request): void {
  let urlHost = '';
  try {
    urlHost = new URL(request.url).host.toLowerCase();
  } catch {
    // 非法 URL 由后续业务处理；这里仅保留空 host，Origin 校验会拒绝它。
  }

  const hostHeader = request.headers.get('host');
  const requestHost = (hostHeader ?? urlHost).toLowerCase();

  if (hostHeader !== null) {
    const hostname = hostnameOf(hostHeader);
    if (hostname === null || !isLoopbackHostname(hostname)) {
      throw forbidden('内部 API 仅允许本机（127.0.0.1/localhost/[::1]）访问');
    }
  }

  const origin = request.headers.get('origin');
  if (origin !== null) {
    let originUrl: URL;
    try {
      originUrl = new URL(origin);
    } catch {
      throw forbidden('请求来源不合法');
    }
    if (originUrl.protocol !== 'http:' && originUrl.protocol !== 'https:') {
      throw forbidden('请求来源不合法');
    }
    if (!isLoopbackHostname(originUrl.hostname)) {
      throw forbidden('内部 API 仅允许本机来源访问');
    }
    if (originUrl.host.toLowerCase() !== requestHost) {
      throw forbidden('跨源请求被拒绝');
    }
  }

  const site = request.headers.get('sec-fetch-site');
  if (site !== null && site !== 'same-origin' && site !== 'none') {
    throw forbidden('跨站请求被拒绝');
  }
}
