import type { MemoryWorkspaceRepository } from '@wbfm/database';
import type {
  MemoryWorkspaceActor,
  MemoryWorkspaceReview,
} from '@wbfm/shared/types';
import { ApiError } from '@wbfm/shared/errors';
import type { ServiceDeps } from '../../../services/base/deps';
import { createMemoryService } from '../../../memory/memory-service';

/** v5.4：dreaming 对规则提出反驳复核（永不自动通过，确认后才标记 refuted）。 */

export interface RuleRefuteInput {
  assistantId: string;
  memoryId: string;
  evidenceMessageIds: string[];
  confidence: number;
}

export function createRuleRefute(
  deps: ServiceDeps,
  repo: MemoryWorkspaceRepository,
  t1ReviewHours: number,
) {
  function request(input: RuleRefuteInput): { review: MemoryWorkspaceReview } {
    const memory = createMemoryService(deps).get(input.memoryId);
    if (
      !memory ||
      memory.kind !== 'rule' ||
      (memory.assistantId !== null && memory.assistantId !== input.assistantId)
    ) {
      throw new ApiError('WORKSPACE_NOT_FOUND', `规则不存在：${input.memoryId}`);
    }
    const review = repo.createReview({
      assistantId: input.assistantId,
      action: 'refute',
      path: null,
      payload: {
        content: memory.content,
        memoryId: memory.id,
        evidenceMessageIds: input.evidenceMessageIds,
        confidence: input.confidence,
        sourceConversationId: null,
      },
      expiresAt:
        t1ReviewHours > 0
          ? new Date(Date.now() + t1ReviewHours * 3600_000).toISOString()
          : new Date().toISOString(),
    });
    return { review };
  }

  function apply(memoryId: string | undefined, actor: MemoryWorkspaceActor): void {
    if (!memoryId) throw new ApiError('WORKSPACE_NOT_FOUND', '反驳目标缺失');
    createMemoryService(deps).verify(
      memoryId,
      'refuted',
      actor === 'user' ? 'user' : 'system',
    );
  }

  return { request, apply };
}
