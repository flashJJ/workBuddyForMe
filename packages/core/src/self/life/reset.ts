import { createSettingsRepository } from '@wbfm/database';
import { petLifeBibleKey, petLifeBookKey, petLifeDecisionsKey } from '@wbfm/shared/pet-life';
import type { ServiceDeps } from '../../services/base/deps';
import { resolveSelfKey } from '../self-key';

/** 自我重置时联动清理 v7.12 角色圣经/人生之书/决策日志（保留其他设置键）。 */
export function resetPetLifeData(deps: ServiceDeps, selfKey?: string): void {
  const key = selfKey ?? resolveSelfKey(deps);
  const settings = createSettingsRepository(deps.db);
  settings.setJson(petLifeBibleKey(key), null);
  settings.setJson(petLifeBookKey(key), null);
  settings.setJson(petLifeDecisionsKey(key), null);
}
