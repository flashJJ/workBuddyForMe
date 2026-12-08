import {
  createStoryEventRepo,
  createStoryReviewRepo,
  hasMatchingMeetingSource,
  matchesReviewSourceIntegrity,
  type DatabaseInstance,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type { StoryEvent, StoryReview } from '@wbfm/shared/types';
import { createStoryLineQuery } from '../story-line-query';

export type ReviewSourceVerdict = { valid: true } | { valid: false; reason: string };

/** details.review 只含已清空正文的审计快照，供 Web 立即移除旧草稿。 */
export function reviewSourceInvalidError(review: StoryReview): ApiError {
  return new ApiError(
    'STORY_REVIEW_SOURCE_INVALID',
    `来源已失效，回顾正文已清除：${review.invalidReason ?? 'source-invalid'}`,
    { review },
  );
}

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

export class ReviewSourceRaceError extends ApiError {
  constructor(message = '故事回顾来源正在变化，请稍后重试') {
    super('CONFLICT', message);
  }
}

const REFRESH_ATTEMPTS = 3;

/** 最终来源复核与状态迁移共用写锁；网络模型调用不得放入此事务。 */
export function immediateReviewWrite<T>(db: DatabaseInstance, action: () => T): T {
  try {
    return db.transaction(action).immediate();
  } catch (error) {
    if (error instanceof Error && /SQLITE_BUSY|database is locked/i.test(error.message)) {
      throw new ReviewSourceRaceError('故事回顾正在处理其他更新，请稍后重试');
    }
    throw error;
  }
}

/** 读取/确认前调用；失效清除不依赖旧 version，也不误用旧来源结论覆盖新生成。 */
export function invalidateReview(
  db: DatabaseInstance,
  review: StoryReview,
  reason: string,
  updatedAt: string,
): StoryReview {
  const repo = createStoryReviewRepo(db);
  const next = repo.invalidateActive(review.id, {
    reason, updatedAt, expectedDigest: review.generation.sourceDigest ?? null,
  });
  if (next && next.status === 'invalidated') return next;
  throw new ReviewSourceRaceError('故事回顾来源集合已变化，请刷新后重试');
}

export function refreshReviewSources(
  db: DatabaseInstance,
  review: StoryReview,
  options: { meetingMemberIds?: string[]; now?: Date; updatedAt?: string } = {},
): StoryReview {
  const repo = createStoryReviewRepo(db);
  let current = repo.get(review.id) ?? review;
  for (let attempt = 0; attempt < REFRESH_ATTEMPTS; attempt++) {
    if (!['draft', 'confirmed', 'generating'].includes(current.status)) return current;
    const verdict = inspectReviewSources(db, current, options);
    if (verdict.valid) {
      const latest = repo.get(current.id);
      if (!latest) throw new ReviewSourceRaceError('故事回顾不存在，请刷新后重试');
      if (latest.version !== current.version
        || latest.generation.sourceDigest !== current.generation.sourceDigest) {
        current = latest;
        continue;
      }
      return latest;
    }
    const invalidated = repo.invalidateActive(current.id, {
      reason: verdict.reason,
      updatedAt: options.updatedAt ?? new Date().toISOString(),
      expectedDigest: current.generation.sourceDigest ?? null,
    });
    if (invalidated && invalidated.status === 'invalidated') return invalidated;
    if (invalidated === false) {
      const latest = repo.get(current.id);
      if (!latest) throw new ReviewSourceRaceError('故事回顾不存在，请刷新后重试');
      current = latest;
      continue;
    }
    throw new ReviewSourceRaceError('故事回顾状态已变化，请刷新后重试');
  }
  throw new ReviewSourceRaceError('故事回顾来源正在变化，请稍后重试');
}
