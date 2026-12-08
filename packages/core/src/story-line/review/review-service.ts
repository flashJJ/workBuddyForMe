import { createStoryReviewRepo, type DatabaseInstance } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import type { StoryReview, StoryReviewStatus } from '@wbfm/shared/types';
import type {
  StoryReviewQueryInput,
  StoryReviewUpdateInput,
} from '@wbfm/shared/schemas';
import type { AuditService } from '../../governance/audit';
import { immediateReviewWrite, refreshReviewSources } from './review-source-guard';

export interface ReviewViewerOptions {
  meetingMemberIds?: string[];
  now?: () => Date;
}

export function createReviewService(
  db: DatabaseInstance,
  audit?: AuditService,
  viewer: ReviewViewerOptions = {},
) {
  const reviews = createStoryReviewRepo(db);
  const now = () => (viewer.now?.() ?? new Date()).toISOString();

  function auditAction(
    action: 'generated' | 'updated' | 'confirmed' | 'discarded' | 'invalidated',
    review: StoryReview,
    suffix = '',
  ): void {
    audit?.append({
      kind: `story_review_${action}`,
      actor: 'user',
      outcome: `${review.id}:${review.weekKey}:${suffix || review.status}`,
    });
  }

  function owned(reviewId: string, assistantId: string, checkSources = true): StoryReview {
    const review = reviews.get(reviewId);
    if (!review || review.assistantId !== assistantId) {
      throw ApiError.notFound('故事回顾', reviewId);
    }
    return checkSources ? refresh(review) : review;
  }

  function refresh(review: StoryReview): StoryReview {
    return refreshReviewSources(db, review, {
      ...(viewer.meetingMemberIds !== undefined
        ? { meetingMemberIds: viewer.meetingMemberIds } : {}),
      ...(viewer.now ? { now: viewer.now() } : {}),
      updatedAt: now(),
    });
  }

  function requireVersion(review: StoryReview, expectedVersion?: number): void {
    if (expectedVersion !== undefined && expectedVersion !== review.version) {
      throw ApiError.conflict('故事回顾已被其他操作更新，请刷新后重试');
    }
  }

  function list(assistantId: string, query: StoryReviewQueryInput) {
    const page = reviews.list({ ...query, assistantId });
    return { ...page, items: page.items.map(refresh) };
  }

  function get(reviewId: string, assistantId: string): StoryReview {
    return owned(reviewId, assistantId);
  }

  function update(reviewId: string, assistantId: string, input: StoryReviewUpdateInput): StoryReview {
    const original = owned(reviewId, assistantId, false);
    const outcome = immediateReviewWrite(db, () => {
      const current = refresh(original);
      if (current.status === 'invalidated') return { kind: 'invalidated' as const, review: current };
      requireVersion(current, input.expectedVersion);
      if (!['draft', 'confirmed'].includes(current.status)) {
        throw ApiError.conflict(`当前状态 ${current.status} 不能编辑回顾`);
      }
      const updated = reviews.patch(reviewId, {
        ...(input.title !== undefined ? { title: input.title } : {}),
        ...(input.content !== undefined ? { content: input.content } : {}),
        ...(current.status === 'confirmed' ? {
          status: 'draft' as StoryReviewStatus, confirmedAt: null,
        } : {}),
        expectedVersion: current.version,
        updatedAt: now(),
      });
      if (!updated) throw ApiError.conflict('回顾版本已变化，请刷新后重试');
      return { updated, wasConfirmed: current.status === 'confirmed' };
    });
    if (outcome.kind === 'invalidated') {
      throw ApiError.conflict(`来源已失效，回顾正文已清除：${outcome.review.invalidReason ?? 'source-invalid'}`);
    }
    const { updated, wasConfirmed } = outcome;
    auditAction('updated', updated, wasConfirmed ? 'confirmed-to-draft' : 'draft');
    return updated;
  }

  function confirm(reviewId: string, assistantId: string, expectedVersion?: number): StoryReview {
    const original = owned(reviewId, assistantId, false);
    const outcome = immediateReviewWrite(db, () => {
      const current = refresh(original);
      if (current.status === 'invalidated') return { kind: 'invalidated' as const, review: current };
      requireVersion(current, expectedVersion);
      if (current.status === 'confirmed') return { confirmed: current, changed: false };
      if (current.status !== 'draft') {
        throw ApiError.conflict(`当前状态 ${current.status} 不能确认回顾`);
      }
      const other = reviews.activeForWeek(assistantId, current.weekKey);
      if (other && other.id !== current.id && other.status === 'confirmed') {
        throw ApiError.conflict('本周已有确认版本，请先丢弃旧版本');
      }
      const confirmed = reviews.patch(reviewId, {
        status: 'confirmed', confirmedAt: now(), discardedAt: null,
        expectedVersion: current.version, updatedAt: now(),
      });
      if (!confirmed) throw ApiError.conflict('回顾版本已变化，请刷新后重试');
      return { confirmed, changed: true };
    });
    if (outcome.kind === 'invalidated') {
      throw ApiError.conflict(`来源已失效，回顾正文已清除：${outcome.review.invalidReason ?? 'source-invalid'}`);
    }
    if (outcome.changed) auditAction('confirmed', outcome.confirmed);
    return outcome.confirmed;
  }

  function discard(reviewId: string, assistantId: string, expectedVersion?: number): StoryReview {
    const original = owned(reviewId, assistantId, false);
    const outcome = immediateReviewWrite(db, () => {
      const current = refresh(original);
      if (current.status === 'invalidated' && original.status !== 'invalidated') {
        return { kind: 'invalidated' as const, review: current };
      }
      requireVersion(current, expectedVersion);
      if (current.status === 'discarded') return { discarded: current, changed: false };
      if (!['draft', 'confirmed', 'invalidated', 'generating'].includes(current.status)) {
        throw ApiError.conflict(`当前状态 ${current.status} 不能丢弃回顾`);
      }
      const discarded = reviews.patch(reviewId, {
        status: 'discarded', discardedAt: now(),
        ...(current.status === 'invalidated' ? {} : { title: '', content: '' }),
        expectedVersion: current.version, updatedAt: now(),
      });
      if (!discarded) throw ApiError.conflict('回顾版本已变化，请刷新后重试');
      return { discarded, changed: true };
    });
    if (outcome.kind === 'invalidated') {
      throw ApiError.conflict(`来源已失效，回顾正文已清除：${outcome.review.invalidReason ?? 'source-invalid'}`);
    }
    if (outcome.changed) auditAction('discarded', outcome.discarded);
    return outcome.discarded;
  }

  return { list, get, update, confirm, discard };
}

export type ReviewService = ReturnType<typeof createReviewService>;
