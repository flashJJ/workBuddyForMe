import { createSettingsRepository, createSelfRepository } from '@wbfm/database';
import type { SelfDesire } from '@wbfm/shared/types';
import type { AppSettings } from '@wbfm/shared/types';
import type { ServiceDeps } from '../services/base/deps';
import { createSettingsService } from '../services/settings/settings-service';
import { readVoiceSettings } from '../voice/voice-settings';
import { recordSelfEvent } from './self-audit';
import { resolveSelfKey } from './self-key';
import { recordStrategyOutcome } from './self-strategy';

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
/** 发送后多久内算「用户有回应」 */
export const INITIATIVE_REPLY_WINDOW_MS = 10 * MINUTE_MS;
/** 连续无回应达到该次数进入冷却 */
export const INITIATIVE_IGNORE_STREAK = 3;
/** 忽略冷却时长 */
export const INITIATIVE_COOLDOWN_HOURS = 24;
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
  | { ok: true; desire: SelfDesire; prompt: string }
  | { ok: false; reason: InitiativeBlockedReason };

export const INITIATIVE_PROMPT_PREFIX =
  '【此刻你想做】不要解释这是你的心愿，也不要罗列选项；如果想邀请用户一起做，只问一句「要不要我……」，不要直接执行。';

export function buildInitiativePrompt(desire: SelfDesire): string {
  return `${INITIATIVE_PROMPT_PREFIX}\n- ${desire.content}`;
}

function clampInt(value: unknown, min: number, max: number, fallback: number): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  return Math.min(max, Math.max(min, Math.round(value)));
}

function inDoNotDisturb(settings: AppSettings, now: Date): boolean {
  if (settings.doNotDisturbEnabled === false) return false;
  const start = clampInt(settings.doNotDisturbStartHour, 0, 23, 23);
  const end = clampInt(settings.doNotDisturbEndHour, 0, 23, 6);
  const hour = now.getHours();
  if (start === end) return false;
  return start < end ? hour >= start && hour < end : hour >= start || hour < end;
}

function hasUserReply(deps: ServiceDeps, fromIso: string, toIso: string): boolean {
  const row = deps.db
    .prepare(
      `SELECT 1 AS hit FROM messages
        WHERE role = 'user' AND created_at >= ? AND created_at <= ?
        LIMIT 1`,
    )
    .get(fromIso, toIso) as { hit: number } | undefined;
  return Boolean(row);
}

interface InitiativeOutcome {
  replied: number;
  ignored: number;
  cooldownUntil: Date | null;
}

/**
 * 回收上一条已成熟的主动发起：发送 10 分钟后检查是否有用户消息。
 * 每次只评估最早一条未评估记录，幂等；连续 3 次忽略则进入 24h 冷却。
 */
export function evaluateInitiativeOutcomes(
  deps: ServiceDeps,
  options: { selfKey: string; now?: Date },
): InitiativeOutcome {
  const now = options.now ?? new Date();
  const repo = createSelfRepository(deps.db);
  const events = repo.events.list(options.selfKey, 200);
  const sends = events
    .filter((event) => event.action === 'initiative.send')
    .sort((left, right) => Date.parse(left.createdAt) - Date.parse(right.createdAt));
  const outcomes = events.filter(
    (event) => event.action === 'initiative.replied' || event.action === 'initiative.ignored',
  );
  const next = sends[outcomes.length];
  if (next) {
    const sentAt = Date.parse(next.createdAt);
    if (Number.isFinite(sentAt) && now.getTime() - sentAt >= INITIATIVE_REPLY_WINDOW_MS) {
      const replied = hasUserReply(
        deps,
        next.createdAt,
        new Date(sentAt + INITIATIVE_REPLY_WINDOW_MS).toISOString(),
      );
      recordSelfEvent(deps, {
        selfKey: options.selfKey,
        actor: 'system',
        action: replied ? 'initiative.replied' : 'initiative.ignored',
        targetKind: 'desire',
        targetId: next.targetId,
        summary: replied ? '用户有回应' : '10 分钟内无回应',
        at: now.toISOString(),
      });
      recordStrategyOutcome(deps, {
        selfKey: options.selfKey,
        domain: 'initiative',
        key: 'initiative:desire-driven',
        statement: '在他空闲时，用一件我在意的小事开口。',
        success: replied,
        now,
      });
    }
  }

  const fresh = repo.events.list(options.selfKey, 200);
  const outcomeEvents = fresh.filter(
    (event) => event.action === 'initiative.replied' || event.action === 'initiative.ignored',
  );
  let streak = 0;
  let latestIgnored: number | null = null;
  for (const event of outcomeEvents) {
    if (event.action === 'initiative.ignored') {
      streak += 1;
      latestIgnored ??= Date.parse(event.createdAt);
    } else {
      break;
    }
  }
  const cooldownUntil =
    streak >= INITIATIVE_IGNORE_STREAK && latestIgnored !== null
      ? new Date(latestIgnored + INITIATIVE_COOLDOWN_HOURS * HOUR_MS)
      : null;
  const repliedCount = outcomeEvents.filter(
    (event) => event.action === 'initiative.replied',
  ).length;
  return {
    replied: repliedCount,
    ignored: outcomeEvents.length - repliedCount,
    cooldownUntil,
  };
}

function block(
  deps: ServiceDeps,
  selfKey: string,
  reason: InitiativeBlockedReason,
  now: Date,
): ClaimSelfInitiativeResult {
  recordSelfEvent(deps, {
    selfKey,
    actor: 'system',
    action: 'initiative.blocked',
    summary: reason,
    at: now.toISOString(),
  });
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
  if (outcome.cooldownUntil && now < outcome.cooldownUntil) {
    return block(deps, selfKey, 'cooldown', now);
  }

  const sends = repo.events.list(selfKey, 200).filter((event) => event.action === 'initiative.send');
  const dailyLimit = clampInt(settings.selfInitiativeDailyLimit, 1, 10, 3);
  const day = now.toISOString().slice(0, 10);
  if (sends.filter((event) => event.createdAt.startsWith(day)).length >= dailyLimit) {
    return block(deps, selfKey, 'quota', now);
  }
  const minGapMinutes = clampInt(settings.selfInitiativeMinGapMinutes, 30, 1440, 180);
  const latestSend = sends[0];
  if (latestSend) {
    const elapsed = (now.getTime() - Date.parse(latestSend.createdAt)) / MINUTE_MS;
    if (elapsed < minGapMinutes) return block(deps, selfKey, 'gap', now);
  }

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
  return { ok: true, desire, prompt: buildInitiativePrompt(desire) };
}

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
  if (outcome.cooldownUntil && now < outcome.cooldownUntil) {
    return { allowed: false, reason: 'cooldown' };
  }
  const sends = repo.events.list(selfKey, 200).filter((event) => event.action === 'initiative.send');
  const dailyLimit = clampInt(settings.selfInitiativeDailyLimit, 1, 10, 3);
  const day = now.toISOString().slice(0, 10);
  if (sends.filter((event) => event.createdAt.startsWith(day)).length >= dailyLimit) {
    return { allowed: false, reason: 'quota' };
  }
  const minGapMinutes = clampInt(settings.selfInitiativeMinGapMinutes, 30, 1440, 180);
  if (sends[0]) {
    const elapsed = (now.getTime() - Date.parse(sends[0].createdAt)) / MINUTE_MS;
    if (elapsed < minGapMinutes) return { allowed: false, reason: 'gap' };
  }
  const desire = repo.desires.list(selfKey, { status: 'open', limit: 1 });
  if (desire.length === 0) return { allowed: false, reason: 'no-desire' };
  return { allowed: true, reason: 'ok' };
}

export const INITIATIVE_LIMITS = {
  replyWindowMs: INITIATIVE_REPLY_WINDOW_MS,
  ignoreStreak: INITIATIVE_IGNORE_STREAK,
  cooldownHours: INITIATIVE_COOLDOWN_HOURS,
  dayMs: DAY_MS,
};
