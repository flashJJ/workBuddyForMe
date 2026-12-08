import type { DatabaseInstance } from '@wbfm/database';
import type { StoryEventView, StoryReviewSource } from '@wbfm/shared/types';
import { createStoryLineQuery } from '../story-line-query';
import { resolveReviewWeek } from './review-week';

export const REVIEW_MAX_EVENTS = 80;
export const REVIEW_MAX_MEMORY_CHARS = 1200;
export const REVIEW_MAX_TOTAL_CHARS = 24000;
const PAGE_SIZE = 50;
const MAX_PAGES = 4;

export interface ReviewMaterial {
  week: ReturnType<typeof resolveReviewWeek>;
  events: Array<{
    id: string;
    occurredAt: string;
    sourceType: StoryEventView['sourceType'];
    title: string;
    theme: string | null;
    tags: string[];
    cliffhanger: string | null;
    memoryContent: string | null;
  }>;
  sources: StoryReviewSource[];
  truncated: boolean;
  omittedEvents: number;
}

/** 只读取当前助手可见事件；超出预算时明确截断，不把未读事件交给模型。 */
export function collectReviewMaterial(
  db: DatabaseInstance,
  options: { assistantId: string; weekKey: string; meetingMemberIds?: string[] },
): ReviewMaterial {
  const week = resolveReviewWeek(options.weekKey);
  const query = createStoryLineQuery(db);
  const events: ReviewMaterial['events'] = [];
  const sources = new Map<string, StoryReviewSource>();
  let cursor: string | null | undefined;
  let hasMore = false;
  let totalSeen = 0;
  let omittedEvents = 0;
  let usedChars = 0;

  for (let page = 0; page < MAX_PAGES; page++) {
    const result = query.list({
      limit: PAGE_SIZE,
      afterOccurredAt: week.weekStart,
      beforeOccurredAt: week.weekEnd,
      ...(cursor ? { cursor } : {}),
    }, {
      viewer: 'assistant',
      assistantId: options.assistantId,
      ...(options.meetingMemberIds !== undefined
        ? { meetingMemberIds: options.meetingMemberIds } : {}),
    });
    for (const event of result.items) {
      totalSeen++;
      if (events.length >= REVIEW_MAX_EVENTS) { omittedEvents++; continue; }
      const content = clip(event.memoryContent, REVIEW_MAX_MEMORY_CHARS);
      const size = event.title.length + (content?.length ?? 0);
      if (usedChars + size > REVIEW_MAX_TOTAL_CHARS) { omittedEvents++; continue; }
      usedChars += size;
      events.push({
        id: event.id, occurredAt: event.occurredAt, sourceType: event.sourceType,
        title: event.title, theme: event.theme, tags: event.tags,
        cliffhanger: event.cliffhanger, memoryContent: content,
      });
      sources.set(event.id, {
        eventId: event.id, memoryId: event.memoryId, sourceKey: event.sourceKey,
        meetingId: event.meetingId,
      });
    }
    hasMore = Boolean(result.nextCursor);
    if (!hasMore) break;
    cursor = result.nextCursor;
  }
  if (hasMore) omittedEvents += Math.max(0, totalSeen - events.length);
  return {
    week, events, sources: [...sources.values()],
    truncated: omittedEvents > 0 || hasMore, omittedEvents,
  };
}

function clip(value: string | null, max: number): string | null {
  if (!value) return null;
  return value.length > max ? `${value.slice(0, max)}…` : value;
}
