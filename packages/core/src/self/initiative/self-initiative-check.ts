import { createSettingsRepository, createSelfRepository } from '@wbfm/database';
import type { ServiceDeps } from '../../services/base/deps';
import { createSettingsService } from '../../services/settings/settings-service';
import { readVoiceSettings } from '../../voice/voice-settings';
import { resolveSelfKey } from '../self-key';
import {
  clampInt,
  evaluateInitiativeOutcomes,
  inDoNotDisturb,
  type ClaimSelfInitiativeOptions,
  type InitiativeBlockedReason,
} from '../self-initiative';
import { startOfLocalDayIso } from '../temporal/self-date-math';
import { findDueSelfDate } from '../temporal/self-date';
import { canRemindDateToday, hasWeeklyReviewSignal } from './self-initiative-temporal';

const MINUTE_MS = 60 * 1000;
const EPOCH_ISO = '1970-01-01T00:00:00.000Z';

/** 面板/测试：当前是否允许下一次主动发起（会顺带回收上一条成熟发起的回应） */
export function canInitiate(
  deps: ServiceDeps,
  options: ClaimSelfInitiativeOptions = {},
): { allowed: boolean; reason: InitiativeBlockedReason | 'ok' } {
  const settings = createSettingsService(deps).get();
  if (settings.selfMemoryEnabled === false || settings.selfInitiativeEnabled !== true) {
    return { allowed: false, reason: 'disabled' };
  }
  const voice = readVoiceSettings(createSettingsRepository(deps.db));
  if (voice.proactiveEnabled !== true) return { allowed: false, reason: 'proactive-disabled' };
  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const now = options.now ?? new Date();
  const repo = createSelfRepository(deps.db);
  const profile = repo.profile.find(selfKey);
  if (!profile || profile.status !== 'active') return { allowed: false, reason: 'no-profile' };
  if (options.quiet) return { allowed: false, reason: 'quiet' };
  if (options.focus) return { allowed: false, reason: 'focus' };
  if (options.sleeping) return { allowed: false, reason: 'sleeping' };
  if (inDoNotDisturb(settings, now)) return { allowed: false, reason: 'do-not-disturb' };

  const outcome = evaluateInitiativeOutcomes(deps, { selfKey, now });
  if (
    canRemindDateToday(deps, selfKey, now) &&
    findDueSelfDate(deps, { selfKey, now }) !== null
  ) {
    return { allowed: true, reason: 'ok' };
  }
  if (outcome.cooldownUntil && now < outcome.cooldownUntil) {
    return { allowed: false, reason: 'cooldown' };
  }
  const dayStart = startOfLocalDayIso(now);
  const sendActions = ['initiative.send', 'review.remind'] as const;
  const dailyLimit = clampInt(settings.selfInitiativeDailyLimit, 1, 80, 15);
  if (repo.events.countSince(selfKey, sendActions, dayStart) >= dailyLimit) {
    return { allowed: false, reason: 'quota' };
  }
  const minGapMinutes = clampInt(settings.selfInitiativeMinGapMinutes, 30, 1440, 180);
  const latestSend = repo.events.latestSince(selfKey, sendActions, EPOCH_ISO);
  if (latestSend) {
    const elapsed = (now.getTime() - Date.parse(latestSend)) / MINUTE_MS;
    if (elapsed < minGapMinutes) return { allowed: false, reason: 'gap' };
  }
  if (hasWeeklyReviewSignal(deps, selfKey, now)) return { allowed: true, reason: 'ok' };
  const desire = repo.desires.list(selfKey, { status: 'open', limit: 1 });
  if (desire.length === 0) return { allowed: false, reason: 'no-desire' };
  return { allowed: true, reason: 'ok' };
}
