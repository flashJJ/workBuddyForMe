import { createStoryReviewRepo, type DatabaseInstance } from '@wbfm/database';
import type { StoryEventView, StoryReview } from '@wbfm/shared/types';
import type { StoryRecallInput } from '@wbfm/shared/schemas';
import { createStoryLineQuery } from '../story-line-query';
import { refreshReviewSources } from './review-source-guard';
import { resolveReviewWeek } from './review-week';

const MAX_REVIEW_CHARS = 2400;
const MAX_EVENT_CHARS = 1600;
const MAX_REVIEW_TITLE_CHARS = 160;
const MAX_EVENT_TITLE_CHARS = 500;
export const MAX_OUTPUT_BYTES = 24_000;
const TRUNCATION_NOTICE = '（结果已截断，请用关键词、周键或线索缩小范围）';
const NOTICE_BYTES = Buffer.byteLength(`\n\n${TRUNCATION_NOTICE}`, 'utf8');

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
  const reviewPage = repo.list({
    assistantId: options.assistantId, status: 'confirmed',
    ...(input.weekKey ? { weekKey: input.weekKey } : {}),
    ...(input.query ? { keyword: input.query } : {}),
    ...(input.threadId ? { eventIds: eventPage.items.map((event) => event.id) } : {}),
    limit: input.limit,
  });
  const reviews = reviewPage.items.map((review) => refreshReviewSources(db, review, {
    ...(options.meetingMemberIds !== undefined
      ? { meetingMemberIds: options.meetingMemberIds } : {}),
    ...(options.now ? { now: options.now() } : {}),
  })).filter((review) => review.status === 'confirmed');

  let truncated = Boolean(eventPage.nextCursor || reviewPage.nextCursor);
  const clip = (value: string | null, max: number): string | null => {
    if (value === null) return null;
    if (value.length <= max) return value;
    truncated = true;
    return value.slice(0, max);
  };
  const boundedReviews = reviews.map((review) => ({
    ...review,
    title: clip(review.title, MAX_REVIEW_TITLE_CHARS) ?? '',
    content: clip(review.content, MAX_REVIEW_CHARS) ?? '',
  }));
  const boundedEvents = eventPage.items.map((event) => ({
    ...event,
    title: clip(event.title, MAX_EVENT_TITLE_CHARS) ?? '',
    memoryContent: clip(event.memoryContent, MAX_EVENT_CHARS),
  }));
  return packRecallResult({ reviews: boundedReviews, events: boundedEvents, truncated });
}

function reviewBlock(review: StoryReview): string {
  return `[已确认周回顾 ${review.weekKey} id=${review.id}]\n${review.title}\n${review.content}`;
}

function eventBlock(event: StoryEventView): string {
  return `[故事事件 ${event.id} ${event.occurredAt} ${event.sourceType}]\n${event.title}`
    + `${event.memoryContent ? `\n${event.memoryContent}` : ''}`;
}

/** 按最终渲染成本选择完整条目；长 ID/元数据也计入，绝不在预算外继续拼接。 */
function packRecallResult(result: StoryRecallResult): StoryRecallResult {
  let used = NOTICE_BYTES;
  let truncated = result.truncated;
  const fit = <T>(items: T[], block: (item: T) => string): T[] => {
    const selected: T[] = [];
    for (const item of items) {
      const text = block(item);
      const cost = Buffer.byteLength(text, 'utf8') + (used > NOTICE_BYTES ? 2 : 0);
      if (used + cost > MAX_OUTPUT_BYTES) {
        truncated = true;
        break;
      }
      used += cost;
      selected.push(item);
    }
    return selected;
  };
  return {
    reviews: fit(result.reviews, reviewBlock),
    events: fit(result.events, eventBlock),
    truncated,
  };
}

export function renderStoryRecall(result: StoryRecallResult): string {
  const packed = packRecallResult(result);
  const parts: string[] = [];
  for (const review of packed.reviews) parts.push(reviewBlock(review));
  for (const event of packed.events) parts.push(eventBlock(event));
  if (packed.truncated) parts.push(TRUNCATION_NOTICE);
  const output = parts.join('\n\n');
  // 防御性硬门：任何未来字段扩展也不能把超限文本交给模型。
  return Buffer.byteLength(output, 'utf8') <= MAX_OUTPUT_BYTES
    ? output
    : `（故事回忆结果过大，请缩小范围后重试）`;
}
