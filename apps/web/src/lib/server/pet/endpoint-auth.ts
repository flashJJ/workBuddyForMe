/**
 * v5.7 桌宠外部端点（Pet MCP / OBS）Web 侧鉴权与限流。
 *
 * - 只接受环回 Host；
 * - token 读数据根 pet-endpoints.json（与桌面端同一份）；
 * - MCP 进程内滑动窗口限流（默认 60 次/分钟）。
 */
import { readPetEndpoints } from '@wbfm/core/pet';
import type { PetEndpointTarget } from '@wbfm/core/pet';
import { ApiError } from '@wbfm/shared/errors';
import type { PetEndpointToken } from '@wbfm/shared/pet';

const RATE_WINDOW_MS = 60_000;
const DEFAULT_PER_MIN = 60;
const hits = new Map<string, number[]>();

export function assertLoopbackHost(request: Request): void {
  const host = request.headers.get('host') ?? new URL(request.url).host;
  if (!host) throw new ApiError('FORBIDDEN', '缺少 Host 头');
  const hostname = (host.split(':')[0] ?? '').toLowerCase().replace(/^\[|\]$/g, '');
  if (hostname !== '127.0.0.1' && hostname !== 'localhost') {
    throw new ApiError('FORBIDDEN', '仅允许本机（127.0.0.1/localhost）访问');
  }
}

export interface PetEndpointAuthResult {
  endpoint: PetEndpointToken;
  token: string;
}

/**
 * 读取并校验端点：
 * - 未启用/无 token → 404（不暴露端点是否存在）；
 * - Bearer 不匹配 → 401。
 */
export function authenticatePetEndpoint(
  request: Request,
  target: PetEndpointTarget,
): PetEndpointAuthResult {
  const state = readPetEndpoints();
  const endpoint = state[target];
  if (!endpoint.enabled || endpoint.token.length === 0) {
    throw new ApiError('NOT_FOUND', '端点未启用');
  }
  const header = request.headers.get('authorization');
  if (header !== `Bearer ${endpoint.token}`) {
    throw new ApiError('UNAUTHORIZED', 'token 无效');
  }
  return { endpoint, token: endpoint.token };
}

export function checkPetRateLimit(
  key: string,
  perMin: number = DEFAULT_PER_MIN,
  now: number = Date.now(),
): { allowed: boolean; retryAfterSec: number } {
  const cutoff = now - RATE_WINDOW_MS;
  const list = (hits.get(key) ?? []).filter((at) => at > cutoff);
  if (list.length >= perMin) {
    const retryAfterSec = Math.max(1, Math.ceil((list[0]! + RATE_WINDOW_MS - now) / 1000));
    hits.set(key, list);
    return { allowed: false, retryAfterSec };
  }
  list.push(now);
  hits.set(key, list);
  return { allowed: true, retryAfterSec: 0 };
}

export function resolvePetOrigin(request: Request): string {
  const url = new URL(request.url);
  return `${url.protocol}//${url.host}`;
}
