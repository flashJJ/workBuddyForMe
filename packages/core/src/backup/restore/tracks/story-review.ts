import { z } from 'zod';
import {
  STORY_REVIEW_STATUSES,
  type StoryReview,
  type StoryReviewSource,
} from '@wbfm/shared/types';
import type { DatabaseInstance } from '@wbfm/database';
import { inspectReviewSources } from '../../../story-line';

const id = z.string().min(1).max(160);
const timestamp = z.string().min(1);

const reviewSchema = z.object({
  id, assistantId: id, weekKey: z.string().min(1).max(20),
  weekStart: z.string().min(1).max(40), weekEnd: z.string().min(1).max(40),
  status: z.enum(STORY_REVIEW_STATUSES), title: z.string().max(160),
  content: z.string().max(12_000), version: z.number().int().min(1),
  generation: z.object({
    model: z.string().nullable().optional(),
    truncated: z.boolean().optional(),
    omittedEvents: z.number().int().min(0).optional(),
    errorCode: z.string().nullable().optional(),
  }).strip().default({}),
  invalidReason: z.string().max(200).nullable().optional(),
  createdAt: timestamp, updatedAt: timestamp,
  confirmedAt: timestamp.nullable().optional(),
  discardedAt: timestamp.nullable().optional(),
});

const sourceSchema = z.object({
  reviewId: id, eventId: id, memoryId: id.nullable().optional(),
  sourceKey: id, meetingId: id.nullable().optional(), createdAt: timestamp,
});

export interface StoryReviewRestoreCounts {
  reviews: { imported: number; skipped: number };
  sources: { imported: number; skipped: number };
}

type ParsedReview = z.infer<typeof reviewSchema>;
type ParsedSource = z.infer<typeof sourceSchema>;

/**
 * v13：回顾必须在故事事件之后恢复；先写回顾审计行，再写来源。
 * 已存在的回顾整行及其来源集合均不补齐，避免旧快照改写本地修订。
 */
export function restoreStoryReviews(
  db: DatabaseInstance,
  reviewRows: unknown[],
  sourceRows: unknown[],
): StoryReviewRestoreCounts {
  const counts: StoryReviewRestoreCounts = {
    reviews: { imported: 0, skipped: 0 },
    sources: { imported: 0, skipped: 0 },
  };
  const parsedReviews: ParsedReview[] = [];
  for (const raw of reviewRows) {
    const parsed = reviewSchema.safeParse(raw);
    if (parsed.success) parsedReviews.push(parsed.data);
    else counts.reviews.skipped++;
  }

  const sourcesByReview = new Map<string, ParsedSource[]>();
  const malformedByReview = new Set<string>();
  for (const raw of sourceRows) {
    const parsed = sourceSchema.safeParse(raw);
    if (!parsed.success) {
      const reviewId = raw && typeof raw === 'object'
        ? (raw as { reviewId?: unknown }).reviewId : undefined;
      if (typeof reviewId === 'string') malformedByReview.add(reviewId);
      counts.sources.skipped++;
      continue;
    }
    const list = sourcesByReview.get(parsed.data.reviewId) ?? [];
    list.push(parsed.data);
    sourcesByReview.set(parsed.data.reviewId, list);
  }

  const assistantExists = db.prepare(`SELECT 1 FROM assistants WHERE id=?`);
  const meetingSourceExists = db.prepare(`SELECT 1 FROM meeting_memory_sources ms
    JOIN story_events se ON se.id=?
    WHERE ms.memory_id=? AND ms.meeting_id=? AND ms.source_event_id=se.source_event_id
      AND se.source_key=ms.memory_id || ':' || ms.meeting_id || ':' || ms.source_event_key`);
  const insertReview = db.prepare(`INSERT OR IGNORE INTO story_reviews(
    id,assistant_id,week_key,week_start,week_end,status,title,content,version,
    generation_json,invalid_reason,created_at,updated_at,confirmed_at,discarded_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const insertSource = db.prepare(`INSERT OR IGNORE INTO story_review_sources(
    review_id,event_id,memory_id,source_key,meeting_id,created_at) VALUES(?,?,?,?,?,?)`);
  const processedReviewIds = new Set<string>();

  for (const review of parsedReviews) {
    processedReviewIds.add(review.id);
    const sources = sourcesByReview.get(review.id) ?? [];
    const verdict = reviewVerdict(db, review, sources, {
      assistantExists: Boolean(assistantExists.get(review.assistantId)),
      malformed: malformedByReview.has(review.id),
      meetingSourceExists: (source) => Boolean(meetingSourceExists.get(
        source.eventId, source.memoryId ?? '', source.meetingId ?? '',
      )),
    });
    const invalidated = verdict !== null;
    const status = invalidated ? 'invalidated' : review.status;
    // failed/discarded/invalidated 都是无正文审计态；即使档案被篡改也不能恢复旧正文。
    const clearBody = invalidated || ['invalidated', 'discarded', 'failed'].includes(status);
    const title = clearBody ? '' : review.title;
    const content = clearBody ? '' : review.content;
    const invalidReason = invalidated
      ? verdict
      : status === 'invalidated' ? review.invalidReason ?? 'source-invalid' : review.invalidReason ?? null;

    try {
      const changed = insertReview.run(
        review.id, review.assistantId, review.weekKey, review.weekStart, review.weekEnd,
        status, title, content, review.version, JSON.stringify(review.generation),
        invalidReason, review.createdAt, review.updatedAt,
        review.confirmedAt ?? null, review.discardedAt ?? null,
      ).changes > 0;
      counts.reviews[changed ? 'imported' : 'skipped']++;
      // 冲突意味着目标库已有同 ID 或同周活动/确认版本；不向本地回顾补旧来源。
      if (!changed) {
        counts.sources.skipped += sources.length;
        continue;
      }
    } catch {
      counts.reviews.skipped++;
      counts.sources.skipped += sources.length;
      continue;
    }

    for (const source of sources) {
      try {
        const changed = insertSource.run(review.id, source.eventId, source.memoryId ?? null,
          source.sourceKey, source.meetingId ?? null, source.createdAt).changes > 0;
        counts.sources[changed ? 'imported' : 'skipped']++;
      } catch {
        counts.sources.skipped++;
      }
    }
  }

  // 来源所属回顾缺失/坏行时不插入孤儿依赖；坏来源行本身已在上面计数。
  for (const [reviewId, sources] of sourcesByReview) {
    if (!processedReviewIds.has(reviewId)) counts.sources.skipped += sources.length;
  }
  return counts;
}

function reviewVerdict(
  db: DatabaseInstance,
  review: ParsedReview,
  sources: ParsedSource[],
  checks: {
    assistantExists: boolean;
    malformed: boolean;
    meetingSourceExists: (source: ParsedSource) => boolean;
  },
): string | null {
  // 丢弃/失败/已失效是终态审计行，不因其历史来源缺失而改写。
  if (!['generating', 'draft', 'confirmed'].includes(review.status)) return null;
  if (!checks.assistantExists) return 'source-assistant-unavailable';
  if (checks.malformed || sources.length === 0) return 'source-missing';

  const view: StoryReview = {
    ...review,
    generation: review.generation,
    invalidReason: review.invalidReason ?? null,
    confirmedAt: review.confirmedAt ?? null,
    discardedAt: review.discardedAt ?? null,
    sources: sources.map(toReviewSource),
  };
  const verdict = inspectReviewSources(db, view, { assistantId: review.assistantId });
  if (!verdict.valid) return verdict.reason;

  for (const source of sources) {
    if (source.meetingId && source.memoryId && !checks.meetingSourceExists(source)) {
      return 'source-missing';
    }
  }
  return null;
}

function toReviewSource(source: ParsedSource): StoryReviewSource {
  return {
    eventId: source.eventId, memoryId: source.memoryId ?? null,
    sourceKey: source.sourceKey, meetingId: source.meetingId ?? null,
  };
}
