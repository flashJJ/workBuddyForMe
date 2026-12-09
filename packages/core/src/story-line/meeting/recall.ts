import type { DatabaseInstance } from '@wbfm/database';
import {
  meetingStoryRecallInputSchema,
  type MeetingStoryRecallInput,
} from '@wbfm/shared/schemas';
import type { MeetingStoryRef } from '@wbfm/shared/types';
import { recallStory } from '../review/review-recall';

export const MEETING_RECALL_LIMITS = {
  outputBytes: 12_000,
  maxReviews: 4,
  maxEvents: 6,
} as const;

const NOTICE = '\n\n（会议故事结果已截断，请用关键词、周次或线索缩小范围）';
const NOTICE_BYTES = Buffer.byteLength(NOTICE, 'utf8');

export interface MeetingRecallOptions {
  assistantId: string;
  /** 会议中启用记忆的完整成员集合，由服务端装配，不接受模型传入。 */
  meetingMemberIds: string[];
  now?: () => Date;
  signal?: AbortSignal;
}

export interface MeetingRecallResult {
  output: string;
  refs: MeetingStoryRef[];
  count: number;
  truncated: boolean;
}

function reviewBlock(review: { id: string; weekKey: string; title: string; content: string }): string {
  return `[已确认周回顾 ${review.weekKey} id=${review.id}]\n${review.title}\n${review.content}`;
}

function eventBlock(event: {
  id: string; occurredAt: string; sourceType: string; title: string; memoryContent: string | null;
}): string {
  return `[故事事件 ${event.id} ${event.occurredAt} ${event.sourceType}]\n${event.title}`
    + `${event.memoryContent ? `\n${event.memoryContent}` : ''}`;
}

/** 会议专用入口：复用单聊授权与来源守卫，但使用更紧的条数/字节预算。 */
export function recallMeetingStory(
  db: DatabaseInstance,
  options: MeetingRecallOptions,
  rawInput: unknown,
): MeetingRecallResult {
  if (options.signal?.aborted) throw new Error('aborted');
  if (!options.meetingMemberIds.includes(options.assistantId)) {
    throw new Error('当前发言人不在会议记忆授权集合');
  }
  const input: MeetingStoryRecallInput = meetingStoryRecallInputSchema.parse(rawInput ?? {});
  const result = recallStory(db, {
    assistantId: options.assistantId,
    meetingMemberIds: options.meetingMemberIds,
    ...(options.now ? { now: options.now } : {}),
  }, input);
  const reviewLimit = Math.min(input.limit, MEETING_RECALL_LIMITS.maxReviews);
  const eventLimit = Math.min(input.limit, MEETING_RECALL_LIMITS.maxEvents);

  const parts: string[] = [];
  const refs: MeetingStoryRef[] = [];
  let used = NOTICE_BYTES;
  let truncated = result.truncated || result.reviews.length > MEETING_RECALL_LIMITS.maxReviews
    || result.events.length > MEETING_RECALL_LIMITS.maxEvents;

  const append = (text: string, ref: MeetingStoryRef): void => {
    const cost = Buffer.byteLength(text, 'utf8') + (parts.length > 0 ? 2 : 0);
    if (used + cost > MEETING_RECALL_LIMITS.outputBytes) {
      truncated = true;
      return;
    }
    used += cost;
    parts.push(text);
    if (refs.length < 8) refs.push(ref);
    else truncated = true;
  };

  for (const review of result.reviews.slice(0, reviewLimit)) {
    append(reviewBlock(review), {
      kind: 'review', id: review.id, weekKey: review.weekKey,
    });
  }
  for (const event of result.events.slice(0, eventLimit)) {
    append(eventBlock(event), {
      kind: 'event', id: event.id, occurredAt: event.occurredAt, sourceType: event.sourceType,
    });
  }
  if (options.signal?.aborted) throw new Error('aborted');

  return {
    output: parts.join('\n\n') + (truncated && parts.length > 0 ? NOTICE : ''),
    refs,
    count: refs.length,
    truncated,
  };
}
