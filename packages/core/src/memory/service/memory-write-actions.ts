/** 记忆写入动作：候选批量入库与单条入库（从 memory-service.ts 外提，守 260 行预警） */
import type { Memory } from '@wbfm/shared/types';
import { ApiError } from '@wbfm/shared/errors';
import type { MemoryEdgeRepository, MemoryRepository } from '@wbfm/database';
import type { ServiceDeps } from '../../services/base/deps';
import type { ExtractedMemory } from '../extractor';
import { createMemoryPersister } from '../lifecycle';
import { syncMeetingGrants } from '../lifecycle/ops/meeting-grants';
import { buildSameSourceEdges } from '../graph';
import { embedTexts } from '../memory-embedding';
import { toExtractedMemory } from '../memory-match';
import type { RememberOneInput, RememberOptions, RememberResult } from '../memory-service-types';

export function createMemoryWriteActions(
  deps: ServiceDeps,
  repo: MemoryRepository,
  edgeRepo: MemoryEdgeRepository,
): {
  rememberCandidates: (candidates: ExtractedMemory[], options?: RememberOptions) => Promise<RememberResult>;
  rememberOne: (input: RememberOneInput, signal?: AbortSignal) => Promise<Memory>;
} {
  const persister = createMemoryPersister(deps.db, repo);
  async function rememberCandidates(
    candidates: ExtractedMemory[],
    options: RememberOptions = {},
  ): Promise<RememberResult> {
    if (candidates.length === 0) {
      return { created: 0, updated: 0, superseded: 0, memories: [] };
    }
    if (options.scope === 'meeting' && !options.recipientIds?.length) {
      throw new ApiError('VALIDATION_ERROR', '会议共享记忆必须指定接收者');
    }
    const embedded = options.skipEmbedding
      ? null
      : await embedTexts(deps, candidates.map((c) => c.content), options.signal);
    const ctx = {
      scope: options.scope ?? 'global',
      assistantId: options.assistantId ?? null,
      sourceConversationId: options.sourceConversationId ?? null,
      sourceMessageId: options.sourceMessageId ?? null,
      source: options.source ?? 'extract',
      recipientIds: options.recipientIds,
      ttlAt: options.ttlAt ?? null,
    } as const;
    const result: RememberResult = { created: 0, updated: 0, superseded: 0, memories: [] };
    const tx = deps.db.transaction((index: number) => {
      const candidate = candidates[index]!;
      const vector = embedded?.vectors[index] ?? null;
      const outcome = persister.persist(candidate, vector, ctx);
      if (ctx.scope === 'meeting') syncMeetingGrants(deps.db, outcome.memory.id, ctx.recipientIds);
      options.onPersisted?.(outcome.memory, outcome.action);
      result.memories.push(outcome.memory);
      if (outcome.action === 'create') result.created += 1;
      else if (outcome.action === 'merge') result.updated += 1;
      else result.superseded += 1;
    });
    candidates.forEach((_, index) => tx(index));
    // 关系边是派生数据：写入失败只告警，不影响记忆落库与回合完成
    try {
      edgeRepo.link(buildSameSourceEdges(result.memories, ctx.sourceMessageId));
    } catch (error) {
      console.warn('[memory] 关系边写入失败', error);
    }
    return result;
  }

  /** 单条记忆入库（情景记忆/摘要/实时约束），复用同一写入决策管线 */
  async function rememberOne(input: RememberOneInput, signal?: AbortSignal): Promise<Memory> {
    if (input.scope === 'meeting' && !input.recipientIds?.length) {
      throw new ApiError('VALIDATION_ERROR', '会议共享记忆必须指定接收者');
    }
    const candidate: ExtractedMemory = {
      ...toExtractedMemory(input),
      subjectKey: input.subjectKey ?? null,
      pinned: input.pinned,
    };
    const embedded = await embedTexts(deps, [candidate.content], signal);
    const vector = embedded?.vectors[0] ?? null;
    const tx = deps.db.transaction(() => {
      const outcome = persister.persist(candidate, vector, {
        scope: input.scope ?? 'global',
        assistantId: input.assistantId ?? null,
        sourceConversationId: input.sourceConversationId ?? null,
        sourceMessageId: input.sourceMessageId ?? null,
        source: input.source ?? 'summary',
        recipientIds: input.recipientIds,
        ttlAt: input.ttlAt ?? null,
      });
      if (input.scope === 'meeting') syncMeetingGrants(deps.db, outcome.memory.id, input.recipientIds);
      return outcome.memory;
    });
    return tx();
  }
  return { rememberCandidates, rememberOne };
}
