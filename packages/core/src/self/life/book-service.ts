import { createSettingsRepository } from '@wbfm/database';
import {
  applyLifeBookAction,
  createDefaultLifeBook,
  petLifeBookKey,
  sanitizeLifeBook,
  type LifeBook,
  type LifeBookAction,
  type LifeBookActionResult,
} from '@wbfm/shared/pet-life';
import type { ServiceDeps } from '../../services/base/deps';
import { resolveSelfKey } from '../self-key';

/** v7.12 人生之书服务：settings_kv 持久化（pet-life.book.<selfKey>），状态机复用 shared。 */
export function getLifeBook(
  deps: ServiceDeps,
  options: { selfKey?: string; now?: Date } = {},
): LifeBook {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const now = (options.now ?? new Date()).toISOString();
  const stored = createSettingsRepository(deps.db).getJson<unknown>(petLifeBookKey(selfKey), null);
  return sanitizeLifeBook(stored, selfKey, now);
}

export function applyLifeBook(
  deps: ServiceDeps,
  action: LifeBookAction,
  options: { selfKey?: string; now?: Date } = {},
): LifeBookActionResult {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const now = (options.now ?? new Date()).toISOString();
  const current = getLifeBook(deps, { selfKey, now: options.now });
  const result = applyLifeBookAction(current, action, now);
  if (result.ok) createSettingsRepository(deps.db).setJson(petLifeBookKey(selfKey), result.book);
  return result;
}

export function resetLifeBook(
  deps: ServiceDeps,
  options: { selfKey?: string; now?: Date } = {},
): LifeBook {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  createSettingsRepository(deps.db).setJson(petLifeBookKey(selfKey), null);
  return createDefaultLifeBook(selfKey, (options.now ?? new Date()).toISOString());
}
