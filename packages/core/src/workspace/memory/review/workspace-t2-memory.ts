import type { MemoryWorkspaceRepository } from '@wbfm/database';
import type { MemoryWorkspaceReview } from '@wbfm/shared/types';
import { MEMORY_WORKSPACE_T2_REVIEW_HOURS } from '@wbfm/shared/constants';
import { ApiError } from '@wbfm/shared/errors';
import {
  workspaceConstraintReviewSchema,
  workspacePinnedReviewSchema,
} from '@wbfm/shared/schemas';
import { createMemoryService } from '../../../memory/memory-service';
import type { ServiceDeps } from '../../../services/base/deps';

const MEMORY_T2_ACTIONS = new Set(['constraint', 'pinned']);

export interface ConstraintChangeRequest {
  assistantId: string;
  content: string;
  subjectKey?: string;
  reason?: string;
}

export interface PinnedChangeRequest {
  assistantId: string;
  memoryId: string;
  pinned: boolean;
  reason?: string;
}

/**
 * v5.5 T2：硬约束与固定项变更。
 * 只创建复核项，永不自动；确认后才写记忆，拒绝/到期只留审计。
 */
export function createMemoryT2Reviews(deps: ServiceDeps, repo: MemoryWorkspaceRepository) {
  const memories = createMemoryService(deps);

  function expiresAt(): string {
    return new Date(Date.now() + MEMORY_WORKSPACE_T2_REVIEW_HOURS * 3600_000).toISOString();
  }

  function requestConstraintChange(input: ConstraintChangeRequest): MemoryWorkspaceReview {
    const { assistantId, ...rest } = input;
    const parsed = workspaceConstraintReviewSchema.safeParse({ kind: 'constraint', ...rest });
    if (!parsed.success) throw ApiError.validation('约束内容不合法');
    return repo.createReview({
      assistantId,
      action: 'constraint',
      path: null,
      payload: parsed.data,
      expiresAt: expiresAt(),
    });
  }

  function requestPinnedChange(input: PinnedChangeRequest): MemoryWorkspaceReview {
    const { assistantId, ...rest } = input;
    const parsed = workspacePinnedReviewSchema.safeParse({ kind: 'pinned', ...rest });
    if (!parsed.success) throw ApiError.validation('固定项参数不合法');
    assertOwnedActive(assistantId, parsed.data.memoryId);
    return repo.createReview({
      assistantId,
      action: 'pinned',
      path: null,
      payload: parsed.data,
      expiresAt: expiresAt(),
    });
  }

  function assertOwnedActive(assistantId: string, memoryId: string): void {
    const target = memories.get(memoryId);
    if (!target || target.status !== 'active') {
      throw ApiError.validation('目标记忆不存在或未生效');
    }
    if (target.scope !== 'assistant' || target.assistantId !== assistantId) {
      throw ApiError.validation('目标记忆不属于当前助手作用域');
    }
  }

  function owns(action: string): boolean {
    return MEMORY_T2_ACTIONS.has(action);
  }

  async function apply(review: MemoryWorkspaceReview): Promise<void> {
    if (review.action === 'constraint') return applyConstraint(review);
    if (review.action === 'pinned') return applyPinned(review);
  }

  async function applyConstraint(review: MemoryWorkspaceReview): Promise<void> {
    const parsed = workspaceConstraintReviewSchema.safeParse(review.payload);
    if (!parsed.success) throw new ApiError('WORKSPACE_NOT_FOUND', '复核负载损坏');
    await memories.rememberOne({
      kind: 'constraint',
      content: parsed.data.content,
      importance: 0.9,
      pinned: true,
      scope: 'assistant',
      assistantId: review.assistantId,
      source: 'dream',
      subjectKey: parsed.data.subjectKey ?? null,
    });
  }

  async function applyPinned(review: MemoryWorkspaceReview): Promise<void> {
    const parsed = workspacePinnedReviewSchema.safeParse(review.payload);
    if (!parsed.success) throw new ApiError('WORKSPACE_NOT_FOUND', '复核负载损坏');
    assertOwnedActive(review.assistantId, parsed.data.memoryId);
    const updated = await memories.setPinned(parsed.data.memoryId, parsed.data.pinned);
    if (!updated) throw ApiError.validation('目标记忆不存在或未生效');
  }

  return { requestConstraintChange, requestPinnedChange, owns, apply };
}

export type MemoryT2Reviews = ReturnType<typeof createMemoryT2Reviews>;
