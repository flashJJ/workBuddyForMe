import type { MemoryWorkspaceRepository } from '@wbfm/database';
import type { MemoryReviewNotice, MemoryWorkspaceReviewAction } from '@wbfm/shared/types';
import { reviewPayloadSchema } from './workspace-review-payload';

/** v5.5：对话卡片只承接 T1；T2 必须在复核队列确认 */
const CONVERSATION_ACTIONS: ReadonlySet<MemoryWorkspaceReviewAction> = new Set([
  'delete',
  'correct',
  'promote',
  'refute',
]);

export function listPendingReviewsForConversation(
  repo: MemoryWorkspaceRepository,
  assistantId: string,
  conversationId: string,
  limit = 3,
): MemoryReviewNotice[] {
  const capped = Math.max(1, Math.min(5, Math.trunc(limit)));
  const notices: MemoryReviewNotice[] = [];
  for (const review of repo.listPendingReviews(assistantId)) {
    if (notices.length >= capped) break;
    if (!CONVERSATION_ACTIONS.has(review.action)) continue;
    const parsed = reviewPayloadSchema.safeParse(review.payload);
    if (!parsed.success || parsed.data.sourceConversationId !== conversationId) continue;
    const excerpt = parsed.data.content.trim().slice(0, 80);
    notices.push({
      id: review.id,
      action: review.action,
      path: review.path,
      summary: excerpt || review.path || review.action,
    });
  }
  return notices;
}
