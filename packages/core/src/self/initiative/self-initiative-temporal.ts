import { createSelfRepository } from '@wbfm/database';
import { SELF_DATE_REMIND_DAILY_MAX, SELF_REVIEW_WEEKLY_MAX } from '@wbfm/shared/constants';
import type { SelfDateView } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { recordSelfEvent } from '../self-audit';
import { buildSelfDatePrompt, findDueSelfDate, markSelfDateAnnounced } from '../temporal/self-date';
import { startOfLocalDayIso, startOfLocalWeekIso } from '../temporal/self-date-math';
import {
  buildWeeklyReview,
  buildWeeklyReviewPrompt,
  isMonday,
  weekKeyOf,
  type SelfWeeklyReview,
} from '../temporal/self-review';

/**
 * v5.10 主动发起的时间分支（纪念日 / 周一回顾）。
 * 纪念日独立日额度；周回顾占心愿额度，由调用方的额度闸门负责。
 */

export interface TemporalClaimOptions {
  selfKey: string;
  now: Date;
  /** v5.9 通道审计：气泡 / 通知 */
  channel?: 'bubble' | 'notification';
}

export interface DateReminderClaim {
  source: 'date';
  date: SelfDateView;
  prompt: string;
  /**
   * v5.11：产出后提交。流式轮真正说出口才标记「今年已提醒」并写审计；
   * 被用户打断或模型失败时保留额度，下一次心跳可以补发。
   */
  commit: () => void;
}

export interface WeeklyReviewClaim {
  source: 'review';
  weekly: SelfWeeklyReview;
  prompt: string;
}

function dateRemindedToday(deps: ServiceDeps, selfKey: string, now: Date): number {
  return createSelfRepository(deps.db).events.countSince(
    selfKey,
    ['date.remind'],
    startOfLocalDayIso(now),
  );
}

/** 当天是否还有纪念日提醒额度（当天最多 1 条） */
export function canRemindDateToday(
  deps: ServiceDeps,
  selfKey: string,
  now: Date,
): boolean {
  return dateRemindedToday(deps, selfKey, now) < SELF_DATE_REMIND_DAILY_MAX;
}

function channelSuffix(channel: TemporalClaimOptions['channel']): string {
  if (!channel) return '';
  return `（${channel === 'notification' ? '通知' : '气泡'}）`;
}

/** 命中提醒窗口且本年未提醒的纪念日；标记与审计延迟到 commit */
export function claimDateReminder(
  deps: ServiceDeps,
  options: TemporalClaimOptions,
): DateReminderClaim | null {
  if (!canRemindDateToday(deps, options.selfKey, options.now)) return null;
  const due = findDueSelfDate(deps, { selfKey: options.selfKey, now: options.now });
  const nextOn = due?.nextOn;
  if (!due || !nextOn) return null;
  const summary = `${due.title}（${due.daysUntil === 0 ? '当天' : `提前 ${due.daysUntil} 天`}）${channelSuffix(options.channel)}`;
  return {
    source: 'date',
    date: due,
    prompt: buildSelfDatePrompt(due, options.now),
    commit: () => {
      markSelfDateAnnounced(deps, due.id, nextOn);
      recordSelfEvent(deps, {
        selfKey: options.selfKey,
        actor: 'self',
        action: 'date.remind',
        targetKind: 'date',
        targetId: due.id,
        summary,
        at: options.now.toISOString(),
      });
    },
  };
}

function weeklyReviewSignal(weekly: SelfWeeklyReview): number {
  return weekly.memories + weekly.milestones + weekly.initiatives + weekly.replies;
}

/** 本周是否还没写过周回顾 */
export function canRemindWeekly(
  deps: ServiceDeps,
  selfKey: string,
  now: Date,
): boolean {
  if (!isMonday(now) || SELF_REVIEW_WEEKLY_MAX <= 0) return false;
  const count = createSelfRepository(deps.db).events.countSince(
    selfKey,
    ['review.remind'],
    startOfLocalWeekIso(now),
  );
  return count < SELF_REVIEW_WEEKLY_MAX;
}

/** 周一回顾：本周一次、有活动才说 */
export function claimWeeklyReview(
  deps: ServiceDeps,
  options: TemporalClaimOptions,
): WeeklyReviewClaim | null {
  if (!canRemindWeekly(deps, options.selfKey, options.now)) return null;
  const weekly = buildWeeklyReview(deps, { selfKey: options.selfKey, now: options.now });
  if (weeklyReviewSignal(weekly) === 0) return null;
  const weekKey = weekKeyOf(options.now);
  recordSelfEvent(deps, {
    selfKey: options.selfKey,
    actor: 'self',
    action: 'review.remind',
    targetKind: 'review',
    targetId: weekKey,
    summary: `周回顾（${weekKey}）${channelSuffix(options.channel)}`,
    at: options.now.toISOString(),
  });
  return { source: 'review', weekly, prompt: buildWeeklyReviewPrompt({ weekly }) };
}

/** 面板预检：本周是否还有回顾可发（不写审计） */
export function hasWeeklyReviewSignal(
  deps: ServiceDeps,
  selfKey: string,
  now: Date,
): boolean {
  if (!canRemindWeekly(deps, selfKey, now)) return false;
  const weekly = buildWeeklyReview(deps, { selfKey, now });
  return weeklyReviewSignal(weekly) > 0;
}
