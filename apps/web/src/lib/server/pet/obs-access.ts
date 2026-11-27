import { readPetEndpoints } from '@wbfm/core/pet';

/**
 * v5.7 OBS 只读页访问判定：
 * - 未启用或无 token → 404（不暴露端点存在）；
 * - token 不匹配 → 403；
 * - 通过 → 返回模型 id。
 */
export type PetObsAccess =
  | { status: 'ok'; modelId: string }
  | { status: 'not_found' }
  | { status: 'forbidden' };

export function resolvePetObsAccess(token: string | undefined | null): PetObsAccess {
  const obs = readPetEndpoints().obs;
  if (!obs.enabled || obs.token.length === 0) return { status: 'not_found' };
  if (token !== obs.token) return { status: 'forbidden' };
  return { status: 'ok', modelId: obs.modelId ?? 'haru' };
}
