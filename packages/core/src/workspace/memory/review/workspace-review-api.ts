import type { MemoryWorkspaceRepository } from '@wbfm/database';
import type { MemoryWorkspaceActor } from '@wbfm/shared/types';
import { listPendingReviewsForConversation } from './workspace-review-pending';
import type { createWorkspaceReviewActions } from '../workspace-review-actions';
import type { WorkspaceT2Reviews } from './workspace-t2-review';
import type { MemoryT2Reviews } from './workspace-t2-memory';

export type WorkspaceReviewActions = ReturnType<typeof createWorkspaceReviewActions>;

type WorkspaceT2Requests = Pick<WorkspaceT2Reviews, 'requestBulkMerge' | 'requestCrossImport'> &
  Pick<MemoryT2Reviews, 'requestConstraintChange' | 'requestPinnedChange'>;

/** v5.5：复核 API 装配（门面只保留一行接线）。 */
export function createWorkspaceReviewApi(
  repo: MemoryWorkspaceRepository,
  reviewActions: () => WorkspaceReviewActions,
  t2Actions: () => WorkspaceT2Requests,
) {
  return {
    correctNote: (input: Parameters<WorkspaceReviewActions['correctNote']>[0]) =>
      reviewActions().correctNote(input),
    promoteFact: (input: Parameters<WorkspaceReviewActions['promoteFact']>[0]) =>
      reviewActions().promoteFact(input),
    requestRuleRefute: (input: Parameters<WorkspaceReviewActions['requestRuleRefute']>[0]) =>
      reviewActions().requestRuleRefute(input),
    /** v5.4 T2：只创建复核项，不落盘 */
    requestBulkMerge: (assistantId: string, paths: string[], targetPath: string) =>
      t2Actions().requestBulkMerge(assistantId, paths, targetPath),
    requestCrossImport: (assistantId: string, sourceAssistantId: string, paths: string[]) =>
      t2Actions().requestCrossImport(assistantId, sourceAssistantId, paths),
    /** v5.5 T2：硬约束/固定项只建复核项，确认前不生效 */
    requestConstraintChange: (input: Parameters<WorkspaceT2Requests['requestConstraintChange']>[0]) =>
      t2Actions().requestConstraintChange(input),
    requestPinnedChange: (input: Parameters<WorkspaceT2Requests['requestPinnedChange']>[0]) =>
      t2Actions().requestPinnedChange(input),
    listReviews: (assistantId: string) => reviewActions().listReviews(assistantId),
    /** v5.5：对话级待确认 T1 复核（按来源会话过滤） */
    pendingReviewsForConversation: (assistantId: string, conversationId: string, limit?: number) =>
      listPendingReviewsForConversation(repo, assistantId, conversationId, limit),
    approveReview: (id: string, actor?: MemoryWorkspaceActor) =>
      reviewActions().approveReview(id, actor),
    rejectReview: (id: string, actor?: MemoryWorkspaceActor) =>
      reviewActions().rejectReview(id, actor),
    expireReviews: (assistantId: string, now?: Date) =>
      reviewActions().expireReviews(assistantId, now),
    getDigest: (assistantId: string, sinceIso: string) =>
      reviewActions().getDigest(assistantId, sinceIso),
  };
}
