import { getMeta, type MemoryWorkspaceRepository } from '@wbfm/database';
import type {
  MemoryWorkspaceActor,
  MemoryWorkspaceReview,
  MemoryWorkspaceWriteInput,
} from '@wbfm/shared/types';
import { ApiError } from '@wbfm/shared/errors';
import type { ServiceDeps } from '../../services/base/deps';
import { createMemoryService } from '../../memory/memory-service';
import { readWorkspaceDigest } from './review/workspace-review-digest';
import { createRuleRefute } from './review/workspace-rule-refute';
import { createReviewExpirer } from './review/workspace-review-expire';
import { reviewPayloadSchema, type ReviewActionInput } from './review/workspace-review-payload';
import type { WorkspaceT2Coordinator } from './review/workspace-t2-review';
import { decideWorkspaceTrust } from './workspace-trust';

/** v5.3 复核/事实提升/摘要：T1 低置信度与 T2 动作的审批闭环。 */

/** 只依赖写入能力，避免与门面服务形成类型环。 */
export interface WorkspaceWritePort {
  write(input: MemoryWorkspaceWriteInput): unknown;
}

export function createWorkspaceReviewActions(
  deps: ServiceDeps,
  repo: MemoryWorkspaceRepository,
  workspace: WorkspaceWritePort,
  options: { autoApproveT1: boolean; t1ReviewHours: number },
  t2: WorkspaceT2Coordinator,
) {
  const ruleRefute = createRuleRefute(deps, repo, options.t1ReviewHours);

  function createReview(
    action: 'correct' | 'promote',
    input: ReviewActionInput,
    path: string | null,
    hours: number,
    kind?: 'fact' | 'preference' | 'rule',
  ): MemoryWorkspaceReview {
    return repo.createReview({
      assistantId: input.assistantId,
      action,
      path,
      payload: {
        content: input.content,
        ...(kind ? { kind } : {}),
        evidenceMessageIds: input.evidenceMessageIds,
        confidence: input.confidence,
        sourceConversationId: input.sourceConversationId ?? null,
      },
      expiresAt:
        hours > 0
          ? new Date(Date.now() + hours * 3600_000).toISOString()
          : new Date().toISOString(),
    });
  }

  function correctNote(input: ReviewActionInput & { path: string }) {
    const trust = options.autoApproveT1
      ? decideWorkspaceTrust({
          action: 'correct',
          hasEvidence: input.evidenceMessageIds.length > 0,
          confidence: input.confidence,
        })
      : { autoApprove: false };
    if (trust.autoApprove) {
      workspace.write({
        assistantId: input.assistantId,
        path: input.path,
        content: input.content,
        actor: 'dream',
      });
      repo.recordEvent({
        assistantId: input.assistantId,
        path: input.path,
        action: 'workspace_auto_approved',
        actor: 'dream',
        after: { kind: 'correct', confidence: input.confidence },
      });
      return { applied: true, review: null };
    }
    return {
      applied: false,
      review: createReview('correct', input, input.path, options.t1ReviewHours),
    };
  }

  async function promoteFact(input: ReviewActionInput & { kind: 'fact' | 'preference' | 'rule' }) {
    const trust = options.autoApproveT1
      ? decideWorkspaceTrust({
          action: 'promote_fact',
          hasEvidence: input.evidenceMessageIds.length > 0,
          confidence: input.confidence,
        })
      : { autoApprove: false };
    if (trust.autoApprove) {
      await applyPromotion(input);
      return { applied: true, review: null };
    }
    return {
      applied: false,
      review: createReview('promote', input, null, options.t1ReviewHours, input.kind),
    };
  }

  /**
   * v5.4：规则反驳复核。反驳会直接影响召回，永远不会自动通过；
   * 用户确认后才把规则标记为 refuted，拒绝/到期则规则保持原状。
   */
  function requestRuleRefute(input: {
    assistantId: string;
    memoryId: string;
    evidenceMessageIds: string[];
    confidence: number;
  }) {
    return ruleRefute.request(input);
  }

  async function applyPromotion(
    input: ReviewActionInput & { kind?: 'fact' | 'preference' | 'rule' },
  ) {
    await createMemoryService(deps).rememberOne({
      kind: input.kind ?? 'fact',
      content: input.content.slice(0, 500),
      importance: 0.8,
      scope: 'assistant',
      assistantId: input.assistantId,
      source: 'dream',
      sourceConversationId: input.sourceConversationId ?? null,
      sourceMessageId: input.evidenceMessageIds[0] ?? null,
    });
    repo.recordEvent({
      assistantId: input.assistantId,
      path: null,
      action: 'workspace_promote_fact',
      actor: 'dream',
      after: { kind: input.kind ?? 'fact', confidence: input.confidence },
    });
  }

  function listReviews(assistantId: string): MemoryWorkspaceReview[] {
    return repo.listPendingReviews(assistantId);
  }

  async function approveReview(
    id: string,
    actor: MemoryWorkspaceActor = 'user',
  ): Promise<MemoryWorkspaceReview> {
    const review = repo.findReview(id);
    if (!review) throw new ApiError('WORKSPACE_NOT_FOUND', `复核项不存在：${id}`);
    if (review.status !== 'pending') return review;
    await applyReview(review, actor);
    repo.resolveReview(id, 'approved', actor);
    repo.recordEvent({
      assistantId: review.assistantId,
      path: review.path,
      action: 'workspace_review_approved',
      actor,
      after: { reviewId: id },
    });
    return repo.findReview(id)!;
  }

  async function rejectReview(
    id: string,
    actor: MemoryWorkspaceActor = 'user',
  ): Promise<MemoryWorkspaceReview> {
    const review = repo.findReview(id);
    if (!review) throw new ApiError('WORKSPACE_NOT_FOUND', `复核项不存在：${id}`);
    if (review.status !== 'pending') return review;
    repo.resolveReview(id, 'rejected', actor);
    repo.recordEvent({
      assistantId: review.assistantId,
      path: review.path,
      action: 'workspace_review_rejected',
      actor,
      after: { reviewId: id },
    });
    return repo.findReview(id)!;
  }

  async function applyReview(review: MemoryWorkspaceReview, actor: MemoryWorkspaceActor): Promise<void> {
    if (t2.owns(review.action)) {
      await t2.apply(review);
      return;
    }
    const parsed = reviewPayloadSchema.safeParse(review.payload);
    if (!parsed.success) throw new ApiError('WORKSPACE_NOT_FOUND', '复核负载损坏');
    if (review.action === 'correct') {
      if (!review.path) throw new ApiError('WORKSPACE_NOT_FOUND', '纠正目标缺失');
      workspace.write({
        assistantId: review.assistantId,
        path: review.path,
        content: parsed.data.content,
        actor: 'dream',
      });
      return;
    }
    if (review.action === 'refute') {
      ruleRefute.apply(parsed.data.memoryId, actor);
      return;
    }
    if (review.action === 'promote') {
      await applyPromotion({ assistantId: review.assistantId, ...parsed.data });
    }
  }

  // v5.4：T2 永不自动应用、到期一律 rejected；逻辑见 review/workspace-review-expire
  const expireReviews = createReviewExpirer(
    repo,
    t2,
    (input) => workspace.write(input),
    applyPromotion,
  );

  return {
    correctNote,
    promoteFact,
    requestRuleRefute,
    listReviews,
    approveReview,
    rejectReview,
    expireReviews,
    getDigest: (assistantId: string, sinceIso: string) =>
      readWorkspaceDigest(deps, repo, assistantId, sinceIso),
  };
}
