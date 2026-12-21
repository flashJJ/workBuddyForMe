import { createSettingsRepository, createSelfRepository } from '@wbfm/database';
import type { SelfDateView, SelfDesire } from '@wbfm/shared/types';
import type { AppSettings } from '@wbfm/shared/types';
import type { ServiceDeps } from '../services/base/deps';
import { createSettingsService } from '../services/settings/settings-service';
import { readVoiceSettings } from '../voice/voice-settings';
import { recordSelfEvent } from './self-audit';
import { resolveSelfKey } from './self-key';
import { startOfLocalDayIso } from './temporal/self-date-math';
import { claimDateReminder, claimWeeklyReview } from './initiative/self-initiative-temporal';
import {
  evaluateInitiativeOutcomes,
  INITIATIVE_COOLDOWN_HOURS,
  INITIATIVE_IGNORE_STREAK,
  INITIATIVE_REPLY_WINDOW_MS,
} from './initiative/self-initiative-outcome';
import type { SelfWeeklyReview } from './temporal/self-review';

export * from './initiative/self-initiative-outcome';

/**
 * v5.8 心愿驱动的主动发起：
 * - 默认关闭；开启后仍需 proactiveEnabled；
 * - 每日上限（默认 3）、两次间隔（默认 180 分钟）、勿扰时段与显式静默上下文；
 * - 连续 3 次无回应 → 冷却 24 小时；
 * - 只生成一句开口，不自动执行任何工具/任务。
 */

const MINUTE_MS = 60 * 1000;
const HOUR_MS = 60 * MINUTE_MS;
const DAY_MS = 24 * HOUR_MS;
/** 同一心愿表达后的冷却，避免反复提同一件事 */
const DESIRE_REUSE_COOLDOWN_HOURS = 6;

export type InitiativeBlockedReason =
  | 'disabled'
  | 'proactive-disabled'
  | 'no-profile'
  | 'quiet'
  | 'focus'
  | 'sleeping'
  | 'do-not-disturb'
  | 'cooldown'
  | 'quota'
  | 'gap'
  | 'no-desire';

export interface ClaimSelfInitiativeOptions {
  selfKey?: string;
  now?: Date;
  quiet?: boolean;
  focus?: boolean;
  sleeping?: boolean;
  /** v5.9：呈现通道，只写审计摘要 */
  channel?: 'bubble' | 'notification';
}

export type ClaimSelfInitiativeResult =
  | { ok: true; source: 'desire'; desire: SelfDesire; prompt: string }
  | { ok: true; source: 'date'; date: SelfDateView; prompt: string; commit: () => void }
  | { ok: true; source: 'review'; weekly: SelfWeeklyReview; prompt: string }
  | { ok: false; reason: InitiativeBlockedReason };

export const INITIATIVE_PROMPT_PREFIX =
  '【此刻你想做】不要解释这是你的心愿，也不要罗列选项；如果想邀请用户一起做，只问一句「要不要我……」，不要直接执行。';

export function buildInitiativePrompt(desire: SelfDesire): string {
  return `${INITIATIVE_PROMPT_PREFIX}\n- ${desire.content}`;
}

export function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

/** 距今足够远的起点：用于「最近一条」查询 */
const EPOCH_ISO = '1970-01-01T00:00:00.000Z';

export function inDoNotDisturb(settings: AppSettings, now: Date): boolean {
  if (settings.doNotDisturbEnabled === false) return false;
  const start = clampInt(settings.doNotDisturbStartHour, 0, 23, 23);
  const end = clampInt(settings.doNotDisturbEndHour, 0, 23, 6);
  const hour = now.getHours();
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

/** 阻塞原因去重窗口：同一原因短时间内只留一条，避免刷屏挤占审计保留窗口 */
const BLOCKED_DEDUPE_MS = 30 * MINUTE_MS;

function block(
  deps: ServiceDeps,
  selfKey: string,
  reason: InitiativeBlockedReason,
  now: Date,
): ClaimSelfInitiativeResult {
  // 同一原因 30 分钟内只记一条：空闲心跳会反复询问，逐条记录会挤掉真正的发起/结果
  const latest = createSelfRepository(deps.db).events.listByActions(
    selfKey,
    ['initiative.blocked'],
    1,
  )[0];
  const duplicated =
    latest?.summary === reason &&
    Number.isFinite(Date.parse(latest.createdAt)) &&
    now.getTime() - Date.parse(latest.createdAt) < BLOCKED_DEDUPE_MS;
  if (!duplicated) {
    recordSelfEvent(deps, {
      selfKey,
      actor: 'system',
      action: 'initiative.blocked',
      summary: reason,
      at: now.toISOString(),
    });
  }
  return { ok: false, reason };
}

/** 领取一次主动发起；阻塞时返回原因并写审计，不抛错 */
export function claimSelfInitiative(
  deps: ServiceDeps,
  options: ClaimSelfInitiativeOptions = {},
): ClaimSelfInitiativeResult {
  const settings = createSettingsService(deps).get();
  if (settings.selfMemoryEnabled === false || settings.selfInitiativeEnabled !== true) {
    return { ok: false, reason: 'disabled' };
  }
  const voice = readVoiceSettings(createSettingsRepository(deps.db));
  if (voice.proactiveEnabled !== true) return { ok: false, reason: 'proactive-disabled' };

  const selfKey = options.selfKey ?? resolveSelfKey(deps);
  const now = options.now ?? new Date();
  const repo = createSelfRepository(deps.db);
  const profile = repo.profile.find(selfKey);
  if (!profile || profile.status !== 'active') return { ok: false, reason: 'no-profile' };

  if (options.quiet) return block(deps, selfKey, 'quiet', now);
  if (options.focus) return block(deps, selfKey, 'focus', now);
  if (options.sleeping) return block(deps, selfKey, 'sleeping', now);
  if (inDoNotDisturb(settings, now)) return block(deps, selfKey, 'do-not-disturb', now);

  const outcome = evaluateInitiativeOutcomes(deps, { selfKey, now });
  const dayStart = startOfLocalDayIso(now);

  // v5.10：纪念日独立日额度，不占心愿额度/间隔/忽略冷却
  const dateClaim = claimDateReminder(deps, { selfKey, now, channel: options.channel });
  if (dateClaim) return { ok: true, ...dateClaim };

  if (outcome.cooldownUntil && now < outcome.cooldownUntil) {
    return block(deps, selfKey, 'cooldown', now);
  }

  const sendActions = ['initiative.send', 'review.remind'] as const;
  const dailyLimit = clampInt(settings.selfInitiativeDailyLimit, 1, 80, 15);
  if (repo.events.countSince(selfKey, sendActions, dayStart) >= dailyLimit) {
    return block(deps, selfKey, 'quota', now);
  }
  const minGapMinutes = clampInt(settings.selfInitiativeMinGapMinutes, 30, 1440, 180);
  const latestSend = repo.events.latestSince(selfKey, sendActions, EPOCH_ISO);
  if (latestSend) {
    const elapsed = (now.getTime() - Date.parse(latestSend)) / MINUTE_MS;
    if (elapsed < minGapMinutes) return block(deps, selfKey, 'gap', now);
  }

  // v5.10：周一回顾，占心愿日额度与间隔
  const reviewClaim = claimWeeklyReview(deps, { selfKey, now, channel: options.channel });
  if (reviewClaim) return { ok: true, ...reviewClaim };

  repo.desires.expireOverdue(selfKey, now.toISOString());
  const desire = repo.desires.pickActionable(selfKey, now.toISOString());
  if (!desire) return block(deps, selfKey, 'no-desire', now);

  repo.desires.recordAct(desire.id, now.toISOString());
  repo.desires.update(desire.id, {
    cooldownUntil: new Date(
      now.getTime() + DESIRE_REUSE_COOLDOWN_HOURS * HOUR_MS,
    ).toISOString(),
  });
  recordSelfEvent(deps, {
    selfKey,
    actor: 'self',
    action: 'initiative.send',
    targetKind: 'desire',
    targetId: desire.id,
    summary: options.channel
      ? `${desire.content}（${options.channel === 'notification' ? '通知' : '气泡'}）`
      : desire.content,
    at: now.toISOString(),
  });
  return { ok: true, source: 'desire', desire, prompt: buildInitiativePrompt(desire) };
}

export const INITIATIVE_LIMITS = {
  replyWindowMs: INITIATIVE_REPLY_WINDOW_MS,
  ignoreStreak: INITIATIVE_IGNORE_STREAK,
  cooldownHours: INITIATIVE_COOLDOWN_HOURS,
  dayMs: DAY_MS,
};
