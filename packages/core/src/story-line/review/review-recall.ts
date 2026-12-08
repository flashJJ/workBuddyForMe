import { createStoryReviewRepo, type DatabaseInstance } from '@wbfm/database';
import type { StoryEventView, StoryReview } from '@wbfm/shared/types';
import type { StoryRecallInput } from '@wbfm/shared/schemas';
import { createStoryLineQuery } from '../story-line-query';
import { refreshReviewSources } from './review-source-guard';
import { resolveReviewWeek } from './review-week';

const MAX_REVIEW_CHARS = 2400;
const MAX_EVENT_CHARS = 1600;
const MAX_OUTPUT_BYTES = 24_000;

export interface StoryRecallResult {
  reviews: StoryReview[];
  events: StoryEventView[];
  truncated: boolean;
}

/** 单聊唯一数据入口：assistantId 必须来自可信 ToolContext，而非模型参数。 */
export function recallStory(
  db: DatabaseInstance,
  options: { assistantId: string; meetingMemberIds?: string[]; now?: () => Date },
  input: StoryRecallInput,
): StoryRecallResult {
  if (input.weekKey) resolveReviewWeek(input.weekKey);
  const eventPage = createStoryLineQuery(db).list({
    limit: input.limit,
    ...(input.query ? { keyword: input.query } : {}),
    ...(input.threadId ? { threadId: input.threadId } : {}),
    ...(input.weekKey ? {
      afterOccurredAt: resolveReviewWeek(input.weekKey).weekStart,
      beforeOccurredAt: resolveReviewWeek(input.weekKey).weekEnd,
    } : {}),
  }, {
    viewer: 'assistant', assistantId: options.assistantId,
    ...(options.meetingMemberIds !== undefined
      ? { meetingMemberIds: options.meetingMemberIds } : {}),
  });

  const repo = createStoryReviewRepo(db);
  const reviews = repo.list({
    assistantId: options.assistantId, status: 'confirmed',
    ...(input.weekKey ? { weekKey: input.weekKey } : {}),
    ...(input.query ? { keyword: input.query } : {}),
    ...(input.threadId ? { eventIds: eventPage.items.map((event) => event.id) } : {}),
    limit: input.limit,
  }).items.map((review) => refreshReviewSources(db, review, {
    ...(options.meetingMemberIds !== undefined
      ? { meetingMemberIds: options.meetingMemberIds } : {}),
    ...(options.now ? { now: options.now() } : {}),
  })).filter((review) => review.status === 'confirmed');

  let bytes = 0;
  let truncated = false;
  const fit = (text: string, maxChars: number): string => {
    const clipped = text.slice(0, maxChars);
    bytes += Buffer.byteLength(clipped, 'utf8');
    if (bytes > MAX_OUTPUT_BYTES || clipped.length < text.length) {
      truncated = true;
      return '';
    }
    return clipped;
  };
  const boundedReviews = reviews.flatMap((review) => {
    const content = fit(review.content, MAX_REVIEW_CHARS);
    if (!content) return [];
    return [{ ...review, content }];
  });
  const boundedEvents = eventPage.items.flatMap((event) => {
    const memoryContent = event.memoryContent ? fit(event.memoryContent, MAX_EVENT_CHARS) : null;
    if (event.memoryContent && !memoryContent) return [];
    return [{ ...event, memoryContent }];
  });
  return { reviews: boundedReviews, events: boundedEvents,
    truncated: truncated || Boolean(eventPage.nextCursor) };
}

export function renderStoryRecall(result: StoryRecallResult): string {
  const parts: string[] = [];
  for (const review of result.reviews) {
    parts.push(`[已确认周回顾 ${review.weekKey} id=${review.id}]\n${review.title}\n${review.content}`);
  }
  for (const event of result.events) {
    parts.push(`[故事事件 ${event.id} ${event.occurredAt} ${event.sourceType}]\n${event.title}`
      + `${event.memoryContent ? `\n${event.memoryContent}` : ''}`);
  }
  if (result.truncated) parts.push('（结果已截断，请用关键词、周键或线索缩小范围）');
  return parts.join('\n\n');
}
