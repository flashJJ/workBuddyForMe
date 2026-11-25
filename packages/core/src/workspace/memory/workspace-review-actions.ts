import { z } from 'zod';
import { getMeta, type MemoryWorkspaceRepository } from '@wbfm/database';
import type {
  MemoryWorkspaceActor,
  MemoryWorkspaceReview,
  MemoryWorkspaceWriteInput,
  MemoryDreamSummary,
} from '@wbfm/shared/types';
import {
  MEMORY_WORKSPACE_CORRECT_MIN_CONFIDENCE,
  MEMORY_WORKSPACE_DREAM_SUMMARY_META_KEY,
  MEMORY_WORKSPACE_PROMOTE_MIN_CONFIDENCE,
} from '@wbfm/shared/constants';
import { ApiError } from '@wbfm/shared/errors';
import type { ServiceDeps } from '../../services/base/deps';
import { createMemoryService } from '../../memory/memory-service';
import { decideWorkspaceTrust } from './workspace-trust';

/** v5.3 复核/事实提升/摘要：T1 低置信度与 T2 动作的审批闭环。 */

/** 只依赖写入能力，避免与门面服务形成类型环。 */
export interface WorkspaceWritePort {
  write(input: MemoryWorkspaceWriteInput): unknown;
}

const payloadSchema = z.object({
  content: z.string().min(1),
  kind: z.enum(['fact', 'preference']).optional(),
  evidenceMessageIds: z.array(z.string()).min(1).max(5),
  confidence: z.number().min(0).max(1),
  sourceConversationId: z.string().nullable().optional(),
});

interface ReviewActionInput {
  assistantId: string;
  content: string;
  evidenceMessageIds: string[];
  confidence: number;
  sourceConversationId?: string | null;
}

export function createWorkspaceReviewActions(
  deps: ServiceDeps,
  repo: MemoryWorkspaceRepository,
  workspace: WorkspaceWritePort,
  options: { autoApproveT1: boolean; t1ReviewHours: number },
) {
  function createReview(
    action: 'correct' | 'promote',
    input: ReviewActionInput,
    path: string | null,
    hours: number,
    kind?: 'fact' | 'preference',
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

  async function promoteFact(input: ReviewActionInput & { kind: 'fact' | 'preference' }) {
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

  async function applyPromotion(input: ReviewActionInput & { kind?: 'fact' | 'preference' }) {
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
    await applyReview(review);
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

  async function expireReviews(assistantId: string, now = new Date()): Promise<number> {
    let resolved = 0;
    for (const review of repo.listPendingReviews(assistantId)) {
      if (!review.expiresAt || Date.parse(review.expiresAt) > now.getTime()) continue;
      // 单条失败不阻塞其余复核，下个调度周期重试
      try {
        const parsed = payloadSchema.safeParse(review.payload);
        if (parsed.success && review.action === 'correct' && review.path) {
          if (parsed.data.confidence >= MEMORY_WORKSPACE_CORRECT_MIN_CONFIDENCE) {
            workspace.write({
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
  }

  function getDigest(assistantId: string, sinceIso: string) {
    const events = repo.listEvents(assistantId, 200).filter((event) => event.createdAt >= sinceIso);
    const counts = new Map<string, number>();
    for (const event of events) counts.set(event.action, (counts.get(event.action) ?? 0) + 1);
    let lastDream: MemoryDreamSummary | null = null;
    try {
      const raw = getMeta(deps.db, MEMORY_WORKSPACE_DREAM_SUMMARY_META_KEY);
      lastDream = raw ? (JSON.parse(raw) as MemoryDreamSummary) : null;
    } catch {
      lastDream = null;
    }
    return {
      assistantId,
      since: sinceIso,
      counts: Object.fromEntries(counts),
      pendingReviews: repo.listPendingReviews(assistantId),
      lastDream,
    };
  }

  async function applyReview(review: MemoryWorkspaceReview): Promise<void> {
    const parsed = payloadSchema.safeParse(review.payload);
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
    if (review.action === 'promote') {
      await applyPromotion({ assistantId: review.assistantId, ...parsed.data });
    }
  }

  return { correctNote, promoteFact, listReviews, approveReview, rejectReview, expireReviews, getDigest };
}
