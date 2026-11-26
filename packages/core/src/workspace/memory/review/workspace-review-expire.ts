import type { MemoryWorkspaceRepository } from '@wbfm/database';
import type { MemoryWorkspaceWriteInput } from '@wbfm/shared/types';
import {
  MEMORY_WORKSPACE_CORRECT_MIN_CONFIDENCE,
  MEMORY_WORKSPACE_PROMOTE_MIN_CONFIDENCE,
} from '@wbfm/shared/constants';
import type { WorkspaceT2Coordinator } from './workspace-t2-review';
import { reviewPayloadSchema, type ReviewActionInput } from './workspace-review-payload';

type PromotionInput = ReviewActionInput & { kind?: 'fact' | 'preference' | 'rule' };

/**
 * v5.3/v5.4 复核到期处理：T2 永不自动应用、到期一律 rejected；
 * 单条失败只告警，不阻塞其余复核，下个调度周期重试。
 */
export function createReviewExpirer(
  repo: MemoryWorkspaceRepository,
  t2: WorkspaceT2Coordinator,
  write: (input: MemoryWorkspaceWriteInput) => unknown,
  applyPromotion: (input: PromotionInput) => Promise<void>,
) {
  return async function expireReviews(assistantId: string, now = new Date()): Promise<number> {
    let resolved = 0;
    for (const review of repo.listPendingReviews(assistantId)) {
      if (!review.expiresAt || Date.parse(review.expiresAt) > now.getTime()) continue;
      if (t2.owns(review.action)) {
        try {
          t2.expire(review);
          resolved += 1;
        } catch (error) {
          console.warn(
            `[memory] T2 复核到期处理失败 ${review.id}：${
              error instanceof Error ? error.message : String(error)
            }`,
          );
        }
        continue;
      }
      try {
        const parsed = reviewPayloadSchema.safeParse(review.payload);
        if (parsed.success && review.action === 'correct' && review.path) {
          if (parsed.data.confidence >= MEMORY_WORKSPACE_CORRECT_MIN_CONFIDENCE) {
            write({
              assistantId,
              path: review.path,
              content: parsed.data.content,
              actor: 'dream',
            });
            repo.resolveReview(review.id, 'approved', 'system');
            repo.recordEvent({
              assistantId,
              path: review.path,
              action: 'workspace_auto_approved',
              actor: 'system',
              after: { reviewId: review.id, kind: 'correct-expired' },
            });
            resolved += 1;
            continue;
          }
        }
        if (parsed.success && review.action === 'promote') {
          if (parsed.data.confidence >= MEMORY_WORKSPACE_PROMOTE_MIN_CONFIDENCE) {
            await applyPromotion({ assistantId, ...parsed.data });
            repo.resolveReview(review.id, 'approved', 'system');
            repo.recordEvent({
              assistantId,
              path: null,
              action: 'workspace_review_approved',
              actor: 'system',
              after: { reviewId: review.id, kind: 'promote-expired' },
            });
            resolved += 1;
            continue;
          }
        }
        repo.resolveReview(review.id, 'expired', 'system');
        resolved += 1;
      } catch (error) {
        console.warn(
          `[memory] 复核到期处理失败 ${review.id}：${error instanceof Error ? error.message : String(error)}`,
        );
      }
    }
    return resolved;
  };
}
