import { createSettingsRepository } from '@wbfm/database';
import {
  appendLifeDecision,
  petLifeDecisionsKey,
  sanitizeDecisionLog,
  type LifeDecisionInput,
  type LifeDecisionLog,
  type LifeDecisionRecord,
} from '@wbfm/shared/pet-life';
import type { ServiceDeps } from '../../services/base/deps';
import { resolveSelfKey } from '../self-key';

/** v7.12 决策日志服务：settings_kv 持久化（pet-life.decisions.<selfKey>），按角色隔离。 */
export function getDecisionLog(
  deps: ServiceDeps,
  options: { selfKey?: string; now?: Date } = {},
): LifeDecisionLog {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const now = (options.now ?? new Date()).toISOString();
  const stored = createSettingsRepository(deps.db).getJson<unknown>(petLifeDecisionsKey(selfKey), null);
  return sanitizeDecisionLog(stored, selfKey, now);
}

export function recordLifeDecision(
  deps: ServiceDeps,
  input: LifeDecisionInput,
  options: { selfKey?: string; now?: Date } = {},
): { log: LifeDecisionLog; record: LifeDecisionRecord } {
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const now = (options.now ?? new Date()).toISOString();
  const current = getDecisionLog(deps, { selfKey, now: options.now });
  const log = appendLifeDecision(current, input, now);
  createSettingsRepository(deps.db).setJson(petLifeDecisionsKey(selfKey), log);
  return { log, record: log.entries[log.entries.length - 1]! };
}
