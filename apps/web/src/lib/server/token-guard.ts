import { createHash, timingSafeEqual } from 'node:crypto';
import { assertManagedToken, readEnv } from '@wbfm/config';
import { ApiError } from '@wbfm/shared/errors';

const TOKEN_HEADER = 'x-wbfm-token';
const TOKEN_QUERY = 'token';
/** v7.38 P0-2：query 令牌只给二进制加载器（GLTFLoader 等）的只读请求用，写方法必须走 header */
const QUERY_TOKEN_METHODS = new Set(['GET', 'HEAD']);

function digest(value: string): Buffer {
  return createHash('sha256').update(value, 'utf8').digest();
}

/** 常量时间比较：先摘要再 timingSafeEqual，避免按长度/内容提前返回泄露时序信息 */
function tokenEquals(provided: string, expected: string): boolean {
  return timingSafeEqual(digest(provided), digest(expected));
}

/** Electron 托管模式（WBFM_SERVER_MANAGED=1）下强制校验启动令牌
 *  接受 header `x-wbfm-token` 或 URL query `?token=`（后者仅 GET/HEAD，给 three.js GLTFLoader
 *  等不走自定义 fetch 的二进制加载器用——它们没法加自定义 header）
 *  v7.70 ARC-08：托管判断与令牌读取走 @wbfm/config 契约，不在守卫里直读 process.env。 */
export function assertToken(request: Request): void {
  const env = readEnv();
  if (!env.isManagedServer) return;
  let expected: string;
  try {
    expected = assertManagedToken(env);
  } catch {
    // 契约抛普通 Error；HTTP 守卫保持既有 ApiError/UNAUTHORIZED 语义
    throw new ApiError('UNAUTHORIZED', '服务未配置访问令牌');
  }

  const providedHeader = request.headers.get(TOKEN_HEADER);
  let provided = providedHeader;
  if (provided === null) {
    const method = (request.method || 'GET').toUpperCase();
    if (QUERY_TOKEN_METHODS.has(method)) {
      provided = new URL(request.url).searchParams.get(TOKEN_QUERY);
    }
  }

  if (provided === null || !tokenEquals(provided, expected)) {
    throw new ApiError('UNAUTHORIZED', '缺失或无效的访问令牌');
  }
}
