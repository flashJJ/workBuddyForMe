import {
  type Memory,
  type MemoryConsolidateSummary,
  type MemoryLifecycleStats,
  type MemoryStatus,
  type MemoryVerificationStatus,
} from '@wbfm/shared/types';
import { ApiError } from '@wbfm/shared/errors';
import {
  createMemoryEdgeRepository,
  createMemoryRepository,
  getMemoryVectorDimension,
  nowIso,
  type MemoryListFilter,
  type MemoryRepository,
} from '@wbfm/database';
import { traceAsync } from '@wbfm/ai';
import type { ServiceDeps } from '../services/base/deps';
import { createPendingRuleReader } from './lifecycle/ops/pending';
import { createMemoryRecall, resolveRecallBudget } from './lifecycle';
import { createMemoryWriteActions } from './service/memory-write-actions';
import { createRecallTraceBuffer } from './monitoring/recall-trace-buffer';
import {
  clearAllMemories,
  clearMemoriesByStatus,
  createManualMemory,
  createMemoryReadActions,
  readLifecycleStats,
  removeMemory,
  runLifecycleEventRollup,
  updateMemory,
  type MemoryGovernanceFields,
} from './lifecycle/ops';
import type {
  MemoryEventRollupOptions,
  MemoryEventRollupResult,
} from './lifecycle/memory-event-rollup';
import { runMemoryConsolidation } from './graph';
import { createMemoryStats } from './lifecycle/memory-stats';
import { runMemoryDecay, type DecayOptions, type DecayResult } from './memory-decay';
import { embedTexts } from './memory-embedding';
import type {
  ManualMemoryInput,
  MemoryRecallRequest,
  MemoryRecallTrace,
  RecalledMemory,
} from './memory-service-types';

export type {
  ManualMemoryInput,
  MemoryRecallBudget,
  MemoryRecallRequest,
  MemoryRecallScene,
  MemoryRecallTrace,
  RecalledMemory,
  RememberOneInput,
  RememberOptions,
  RememberResult,
} from './memory-service-types';

/**
 * v0.5 M3 长期记忆服务（v2.26 升级）：
 * - 写入：向量最近邻 + 同主体键 → create/merge/supersede，审计与主写入同事务；
 * - 召回：向量 + FTS 混合打分，作用域过滤，置顶硬约束固定注入；
 * - 管理 CRUD：M4 设置页复用。
 * 嵌入模型未配置时仍可写入，召回退化为纯关键词。
 */

export function createMemoryService(deps: ServiceDeps) {
  const repo: MemoryRepository = createMemoryRepository(deps.db);
  const edgeRepo = createMemoryEdgeRepository(deps.db);
  const { rememberCandidates, rememberOne } = createMemoryWriteActions(deps, repo, edgeRepo);
  const recaller = createMemoryRecall(deps.db, repo, edgeRepo);
  const stats = createMemoryStats(deps.db, repo);
  /** 最近召回解释轨迹（内存环形缓冲，不落库、不上报） */
  const traceBuffer = createRecallTraceBuffer();


  /** v4.21：统一召回入口——场景决定预算，返回仍为 RecalledMemory[] */
  async function recall(request: MemoryRecallRequest): Promise<RecalledMemory[]> {
    const trimmed = request.query.trim();
    if (!trimmed) return [];
    const scene = request.scene ?? 'chat';
    const budget = resolveRecallBudget(scene, request.budget);
    return traceAsync(
      {
        name: 'memory_recall',
        runType: 'retriever',
        parent: request.traceParent ?? null,
        inputs: { queryLength: trimmed.length, scene, budget },
      },
      async () => {
        const startedAt = Date.now();
        let vector: number[] | null = null;
        if (getMemoryVectorDimension(deps.db) !== null) {
          const embedded = await embedTexts(deps, [trimmed], request.signal);
          vector = embedded?.vectors[0] ?? null;
        }
        const result = recaller.collect({
          query: trimmed,
          vector,
          scope: {
            assistantId: request.assistantId ?? null,
            conversationId: request.conversationId ?? null,
            ...(request.meetingMemberIds !== undefined
              ? { meetingMemberIds: request.meetingMemberIds }
              : {}),
          },
          budget,
        });
        stats.recordRecall(
          result.memories.length,
          result.memories.filter((memory) => memory.reason === 'neighbor').length,
        );
        traceBuffer.record({ scene, startedAt, queryLength: trimmed.length, result });
        return result.memories;
      },
      (memories) => ({ recalled: memories.length }),
    );
  }

  /** M4 管理页：手工新建（全局作用域，不参与自动去重合并） */
  const createManual = (input: ManualMemoryInput, signal?: AbortSignal): Promise<Memory> =>
    createManualMemory({ deps, repo }, input, signal);

  const update = (
    id: string,
    fields: MemoryGovernanceFields,
    signal?: AbortSignal,
  ): Promise<Memory | null> => updateMemory({ deps, repo }, id, fields, signal);

  const list = (filter: MemoryListFilter = {}): Memory[] => repo.list(filter);
  const get = (id: string): Memory | null => repo.findById(id);

  /** v5.4：规则确认/反驳（其他类型拒绝；确认后才进入系统提示） */
  function verify(
    id: string,
    status: Exclude<MemoryVerificationStatus, 'unverified'>,
    actor: 'user' | 'system' = 'user',
  ): Memory | null {
    const existing = repo.findById(id);
    if (!existing) return null;
    if (existing.kind !== 'rule') {
      throw new ApiError('MEMORY_VERIFICATION_UNSUPPORTED', '只有规则记忆支持确认或反驳');
    }
    if (existing.verificationStatus === status) return existing;
    const updated = repo.update(id, {
      verificationStatus: status,
      verifiedAt: nowIso(),
    });
    if (updated) {
      repo.recordEvent(
        Number(id),
        status === 'confirmed' ? 'confirm' : 'refute',
        existing,
        updated,
        actor,
      );
    }
    return updated;
  }

  function remove(id: string): boolean {
    return removeMemory({ deps, repo, edgeRepo }, id);
  }

  /** 物理清空记忆库、向量与全文索引（二次确认由 UI 负责） */
  function clearAll(): number {
    return clearAllMemories({ deps, repo, edgeRepo });
  }
  function clearByStatus(status: MemoryStatus): number {
    return clearMemoriesByStatus({ deps, repo, edgeRepo }, status);
  }

  /** P2 遗忘策略：decay_score 分档 + TTL 到期软归档，具体逻辑在 memory-decay.ts */
  const runDecay = (options: DecayOptions = {}): DecayResult =>
    runMemoryDecay(deps.db, repo, options);

  /** P2 线上计数：零召回率 / superseded 比例 / 用户纠正次数 */
  const getStats = (): MemoryLifecycleStats => readLifecycleStats(stats);

  /** v2.28 P1：审计事件轮转（保留期外聚合计数并删除原文） */
  function runEventRollup(options: MemoryEventRollupOptions = {}): MemoryEventRollupResult {
    return runLifecycleEventRollup(deps, options);
  }

  /** v2.31 P1：空闲整理（同义主体归一、重复内容归档、悬空边清理） */
  const consolidate = (options: { now?: Date; limit?: number } = {}): MemoryConsolidateSummary =>
    runMemoryConsolidation(deps.db, repo, edgeRepo, options);

  /** v4.21：最近召回解释轨迹（只读元数据，最近 5 次） */
  function getRecallTraces(limit = 5): MemoryRecallTrace[] {
    return traceBuffer.list().slice(-Math.max(1, limit)).reverse();
  }

  return {
    rememberCandidates,
    rememberOne,
    recall,
    createManual,
    update,
    verify,
    pendingRules: createPendingRuleReader(repo),
    /** v5.5：固定项与变更追溯 */
    ...createMemoryReadActions(deps, repo),
    remove,
    clearAll,
    clearByStatus,
    runDecay,
    runEventRollup,
    consolidate,
    getStats,
    getRecallTraces,
    list,
    get,
  };
}

export type MemoryService = ReturnType<typeof createMemoryService>;
