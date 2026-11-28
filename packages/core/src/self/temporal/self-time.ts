import {
  createConversationRepository,
  createRelationshipMilestoneRepository,
  createSelfRepository,
} from '@wbfm/database';
import { SELF_TIME_BLOCK_MAX_CHARS, SELF_TIME_UPCOMING_DAYS } from '@wbfm/shared/constants';
import type { SelfProfile } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import { listSelfDateViews } from './self-date';
import { resolveSelfAssistant } from './self-assistant';
import {
  daysBetween,
  formatLocalDateLabel,
  formatLocalDay,
  localDayOf,
  parseLocalDay,
  weekdayLabel,
} from './self-date-math';

/**
 * v5.10 时间感：相处起点、第 N 天、上次聊天与临近纪念日。
 * 只读既有表；时间块最多两行，两行内容合计不超过 80 字。
 */

export interface SelfTimeOptions {
  selfKey: string;
  now?: Date;
  /** 当前会话：用于排除「刚刚这次」，计算上次聊天 */
  conversationId?: string;
  profile?: SelfProfile | null;
}

/** 相处起点：关系里程碑 day_1 优先，缺省自我档案创建时间 */
export function resolveCompanionStartIso(
  deps: ServiceDeps,
  selfKey: string,
  profile: SelfProfile | null,
): string | null {
  const assistant = resolveSelfAssistant(deps);
  if (assistant) {
    const milestones = createRelationshipMilestoneRepository(deps.db).findByAssistant(assistant.id);
    const dayOne = milestones.find((item) => item.milestoneKey === 'day_1');
    if (dayOne?.achievedAt) return dayOne.achievedAt;
  }
  if (profile?.selfKey === selfKey && profile.createdAt) return profile.createdAt;
  return null;
}

/** 相处第 N 天：起点当天算第 1 天 */
export function daysTogether(startIso: string | null, now: Date): number {
  const start = localDayOf(startIso);
  if (!start) return 1;
  return Math.max(1, daysBetween(start, now) + 1);
}

/** 上次聊天：排除当前会话后最近一次发消息的自然日差 */
export function describeLastChat(
  deps: ServiceDeps,
  conversationId: string | undefined,
  now: Date,
): string | null {
  if (!conversationId) return null;
  const assistant = resolveSelfAssistant(deps);
  const latest = createConversationRepository(deps.db).latestMessageAtExcept(
    conversationId,
    assistant?.id,
  );
  const day = localDayOf(latest);
  if (!day) return null;
  const diff = daysBetween(day, now);
  if (diff <= 0) return '上次聊天就是今天';
  if (diff === 1) return '上次聊天在昨天';
  return `上次聊天在 ${diff} 天前`;
}

function clipTitle(title: string, max = 16): string {
  return title.length > max ? `${title.slice(0, max)}…` : title;
}

/** 生成 0–2 行时间块；任何异常返回空数组，不阻断对话 */
export function buildTimeLines(deps: ServiceDeps, options: SelfTimeOptions): string[] {
  try {
    const now = options.now ?? new Date();
    const profile =
      options.profile ?? createSelfRepository(deps.db).profile.find(options.selfKey);
    if (profile && profile.status !== 'active') return [];
    const start = resolveCompanionStartIso(deps, options.selfKey, profile);
    const dayCount = daysTogether(start, now);
    const parts = [
      `今天是 ${formatLocalDay(now)} ${weekdayLabel(now)}`,
      `你们一起走到第 ${dayCount} 天`,
    ];
    const lastChat = describeLastChat(deps, options.conversationId, now);
    if (lastChat) parts.push(lastChat);
    const lines = [`- 此刻：${parts.join('；')}。`];

    const upcoming = listSelfDateViews(deps, { selfKey: options.selfKey, now }).find(
      (date) =>
        date.enabled &&
        date.daysUntil !== null &&
        date.daysUntil >= 0 &&
        date.daysUntil <= SELF_TIME_UPCOMING_DAYS,
    );
    if (upcoming && upcoming.nextOn) {
      const nextDay = parseLocalDay(upcoming.nextOn);
      if (!nextDay) return lines;
      const ordinal = upcoming.ordinal === null ? '' : `（第 ${upcoming.ordinal} 个）`;
      const when = upcoming.daysUntil === 0 ? '就是今天' : `还有 ${upcoming.daysUntil} 天`;
      const line =
        `- 临近的日子：${formatLocalDateLabel(nextDay)}` +
        `「${clipTitle(upcoming.title)}」${when}${ordinal}。`;
      const totalChars = (lines[0] ?? '').replace(/^- /, '').length + line.replace(/^- /, '').length;
      if (totalChars <= SELF_TIME_BLOCK_MAX_CHARS) lines.push(line);
    }
    return lines;
  } catch (error) {
    console.warn(
      `[wbfm] 时间块生成失败，本轮不注入：${
        error instanceof Error ? error.message : String(error)
      }`,
    );
    return [];
  }
}
