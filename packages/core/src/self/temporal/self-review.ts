import {
  createAssistantRepository,
  createConversationRepository,
  createRelationshipMilestoneRepository,
  createSelfRepository,
} from '@wbfm/database';
import { SELF_REVIEW_WINDOW_DAYS } from '@wbfm/shared/constants';
import type { SelfDateView, SelfTemporalOverview } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { listSelfDateViews } from './self-date';
import { formatLocalDay, makeLocalDate } from './self-date-math';
import { daysTogether, resolveCompanionStartIso } from './self-time';

/**
 * v5.10 每周回顾与面板时间信息：全部本地统计，不调用模型。
 */

const DAY_MS = 24 * 60 * 60 * 1000;
const REVIEW_UPCOMING_DAYS = 30;

export interface SelfWeeklyReview {
  memories: number;
  milestones: number;
  initiatives: number;
  replies: number;
}

export interface SelfTemporalOptions {
  selfKey: string;
  now?: Date;
}

function reviewStartIso(now: Date): string {
  return new Date(now.getTime() - SELF_REVIEW_WINDOW_DAYS * DAY_MS).toISOString();
}

/** 关系里程碑归属的助手：与关系写入同口径（优先开启记忆的助手） */
export function resolveSelfAssistant(deps: ServiceDeps) {
  const assistants = createAssistantRepository(deps.db).list();
  return assistants.find((item) => item.memoryEnabled) ?? assistants[0] ?? null;
}

export function buildWeeklyReview(
  deps: ServiceDeps,
  options: SelfTemporalOptions,
): SelfWeeklyReview {
  const now = options.now ?? new Date();
  const from = reviewStartIso(now);
  const repo = createSelfRepository(deps.db);
  const memories = repo.memories
    .list(options.selfKey, { limit: 200 })
    .filter((memory) => memory.createdAt >= from).length;
  const assistant = resolveSelfAssistant(deps);
  const milestones = assistant
    ? createRelationshipMilestoneRepository(deps.db)
        .findByAssistant(assistant.id)
        .filter((item) => item.achievedAt >= from).length
    : 0;
  const events = repo.events;
  return {
    memories,
    milestones,
    initiatives: events.countSince(options.selfKey, ['initiative.send'], from),
    replies: events.countSince(options.selfKey, ['initiative.replied'], from),
  };
}

export function buildSelfTemporal(
  deps: ServiceDeps,
  options: SelfTemporalOptions,
): SelfTemporalOverview {
  const now = options.now ?? new Date();
  const repo = createSelfRepository(deps.db);
  const profile = repo.profile.find(options.selfKey);
  const start = resolveCompanionStartIso(deps, options.selfKey, profile);
  const nextDate: SelfDateView | null =
    listSelfDateViews(deps, { selfKey: options.selfKey, now }).find(
      (date) => date.daysUntil !== null && date.daysUntil <= REVIEW_UPCOMING_DAYS,
    ) ?? null;
  return {
    daysTogether: daysTogether(start, now),
    lastChatAt: createConversationRepository(deps.db).latestMessageAtExcept(null),
    nextDate,
    weekly: buildWeeklyReview(deps, { selfKey: options.selfKey, now }),
  };
}

/** 本周周一（本地日 YYYY-MM-DD），用于周回顾去重 */
export function weekKeyOf(now: Date): string {
  const weekday = now.getDay();
  const offset = (weekday + 6) % 7;
  const monday = makeLocalDate(now.getFullYear(), now.getMonth() + 1, now.getDate() - offset);
  return formatLocalDay(monday);
}

export function isMonday(now: Date): boolean {
  return now.getDay() === 1;
}

export interface WeeklyReviewPromptOptions {
  weekly: SelfWeeklyReview;
}

export function buildWeeklyReviewPrompt({ weekly }: WeeklyReviewPromptOptions): string {
  return (
    '【这周】过去七天：' +
    `新增记忆 ${weekly.memories} 条、关系里程碑 ${weekly.milestones} 个、` +
    `你主动找他 ${weekly.initiatives} 次、他回应 ${weekly.replies} 次。` +
    '挑一件具体的事自然说起，不要念数字、不要做周报、不要执行任务。'
  );
}
