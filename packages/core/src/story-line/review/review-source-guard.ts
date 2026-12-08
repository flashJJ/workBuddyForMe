import {
  createStoryEventRepo,
  createStoryReviewRepo,
  hasMatchingMeetingSource,
  matchesReviewSourceIntegrity,
  type DatabaseInstance,
} from '@wbfm/database';
import type { StoryEvent, StoryReview } from '@wbfm/shared/types';
import { createStoryLineQuery } from '../story-line-query';

export type ReviewSourceVerdict = { valid: true } | { valid: false; reason: string };

const EVENT_BATCH = 50;

/** 与助手故事查询保持同一授权谓词；这里额外核对生成时的来源身份快照。 */
export function inspectReviewSources(
  db: DatabaseInstance,
  review: StoryReview,
  options: { assistantId?: string; meetingMemberIds?: string[]; now?: Date } = {},
): ReviewSourceVerdict {
  if (review.sources.length === 0) return { valid: false, reason: 'source-missing' };
  if (!matchesReviewSourceIntegrity(review.generation, review.sources)) {
    return { valid: false, reason: 'source-set-incomplete' };
  }
  const assistantId = options.assistantId ?? review.assistantId;
  const eventRepo = createStoryEventRepo(db);
  const ids = review.sources.map((source) => source.eventId);
  const visible = new Map<string, StoryEvent>();
  const query = createStoryLineQuery(db);
  for (let offset = 0; offset < ids.length; offset += EVENT_BATCH) {
    const result = query.list({ eventIds: ids.slice(offset, offset + EVENT_BATCH), limit: EVENT_BATCH }, {
      viewer: 'assistant', assistantId,
      ...(options.meetingMemberIds !== undefined
        ? { meetingMemberIds: options.meetingMemberIds } : {}),
    });
    for (const event of result.items) visible.set(event.id, event);
  }

  for (const source of review.sources) {
    const event = eventRepo.getById(source.eventId);
    if (!event) return { valid: false, reason: 'source-missing' };
    if (event.status !== 'active') return { valid: false, reason: 'source-forgotten' };
    if (event.sourceKey !== source.sourceKey
      || (event.memoryId ?? null) !== source.memoryId
      || (event.meetingId ?? null) !== source.meetingId) {
      return { valid: false, reason: 'source-identity-mismatch' };
    }
    if (event.sourceType === 'meeting' && !hasMatchingMeetingSource(db, event)) {
      return { valid: false, reason: 'source-meeting-missing' };
    }
    if (visible.has(event.id)) continue;
    return { valid: false, reason: diagnoseInvisibleEvent(db, event, options.now ?? new Date()) };
  }
  return { valid: true };
}

function diagnoseInvisibleEvent(db: DatabaseInstance, event: StoryEvent, now: Date): string {
  if (event.sourceType === 'performance' && !event.memoryId) return 'source-access-revoked';
  if (!event.memoryId) return 'source-memory-missing';
  const memory = db.prepare(`SELECT status,scope,assistant_id,superseded_by,ttl_at
    FROM memories WHERE id=?`).get(Number(event.memoryId)) as {
      status: string; scope: string; assistant_id: string | null;
      superseded_by: number | null; ttl_at: string | null;
    } | undefined;
  if (!memory) return 'source-memory-missing';
  if (memory.superseded_by !== null) return 'source-memory-superseded';
  if (memory.status !== 'active') return 'source-memory-inactive';
  if (memory.ttl_at && Date.parse(memory.ttl_at) <= now.getTime()) return 'source-expired';
  if (memory.scope === 'global') return 'source-invalid-global';
  if (memory.scope === 'meeting') return 'source-access-revoked';
  return 'source-scope-denied';
}

/** 读取/确认前调用；version 条件保证不会覆盖并发中的新状态。 */
export function invalidateReview(
  db: DatabaseInstance,
  review: StoryReview,
  reason: string,
  updatedAt: string,
): StoryReview {
  if (review.status === 'invalidated') return review;
  const next = createStoryReviewRepo(db).patch(review.id, {
    status: 'invalidated', title: '', content: '', invalidReason: reason,
    updatedAt, expectedVersion: review.version,
  });
  if (next) return next;
  return createStoryReviewRepo(db).get(review.id) ?? review;
}

export function refreshReviewSources(
  db: DatabaseInstance,
  review: StoryReview,
  options: { meetingMemberIds?: string[]; now?: Date; updatedAt?: string } = {},
): StoryReview {
  if (!['draft', 'confirmed', 'generating'].includes(review.status)) return review;
  const repo = createStoryReviewRepo(db);
  const current = repo.get(review.id);
  if (current && !['draft', 'confirmed', 'generating'].includes(current.status)) return current;
  // 用数据库最新来源检查删除/篡改；有效时仍返回原对象，让后续 expectedVersion 挡住并发修改。
  const inspected = current ?? review;
  const verdict = inspectReviewSources(db, inspected, options);
  if (verdict.valid) return review;
  return invalidateReview(
    db, review, verdict.reason, options.updatedAt ?? new Date().toISOString(),
  );
}
