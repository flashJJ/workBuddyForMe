import type { Memory, MemoryScope, MemorySource } from '@wbfm/shared/types';
import {
  ensureMemoryVectorTable,
  getMemoryVectorDimension,
  nowIso,
  searchMemoryVectors,
  upsertMemoryFts,
  upsertMemoryVector,
  type DatabaseInstance,
  type MemoryAddFields,
  type MemoryRepository,
} from '@wbfm/database';
import type { ExtractedMemory } from '../extractor';
import { pickDuplicateTarget } from '../memory-match';
import { decideWrite, type MemoryWriteAction } from './memory-write';

/** v2.26 记忆写库编排：向量最近邻 + 同主体键 → 决策 → create/merge/supersede + 审计。 */

export interface PersistContext {
  scope: MemoryScope;
  assistantId: string | null;
  sourceConversationId: string | null;
  sourceMessageId: string | null;
  source: MemorySource;
  /** v6.20：会议记忆接收者，用于精确同界去重。 */
  recipientIds?: string[];
  /** v2.26：临时事件 TTL（null=永久） */
  ttlAt?: string | null;
}

export interface PersistResult {
  memory: Memory;
  action: MemoryWriteAction;
  replacedPrevious: Memory | null;
}

export function createMemoryPersister(db: DatabaseInstance, repo: MemoryRepository) {
  function persist(
    candidate: ExtractedMemory,
    vector: number[] | null,
    ctx: PersistContext,
    actor = 'system',
  ): PersistResult {
    const exactScope = {
      scope: ctx.scope,
      assistantId: ctx.assistantId,
      conversationId: ctx.sourceConversationId,
      recipientIds: ctx.recipientIds,
    };
    // 嵌入模型维度变化后旧向量表不可用：本条记忆降级为只写 FTS，避免整条写入失败
    let effectiveVector = vector;
    if (effectiveVector) {
      const dimension = getMemoryVectorDimension(db);
      if (dimension !== null && dimension !== effectiveVector.length) effectiveVector = null;
    }
    let nearest: { id: string; distance: number } | null = null;
    if (effectiveVector) {
      ensureMemoryVectorTable(db, effectiveVector.length);
      const hit = pickDuplicateTarget(
        searchMemoryVectors(db, {
          vector: effectiveVector,
          k: 1,
          // 会议候选只能与同一可见性边界内的记忆做语义去重，禁止跨私有/共享/全局合并。
          ...(ctx.source === 'meeting' ? { exactScope } : {}),
        })[0],
      );
      if (hit) nearest = { id: String(hit.id), distance: hit.distance };
    }
    const sameSubject = candidate.subjectKey
      ? repo.findActiveBySubject(candidate.subjectKey, exactScope)
      : [];
    const decision = decideWrite({ candidate, nearest, sameSubject });

    // v5.4：规则必须有证据；只有来源消息可用时自动补一条，完全没有证据则降级为 fact
    let kind = candidate.kind;
    let evidence = candidate.evidence ?? null;
    if (kind === 'rule') {
      if (!evidence || evidence.length === 0) {
        evidence = ctx.sourceMessageId
          ? [{ type: 'message', refId: ctx.sourceMessageId }]
          : null;
      }
      if (!evidence || evidence.length === 0) kind = 'fact';
    }

    const fields: MemoryAddFields = {
      kind,
      content: candidate.content.slice(0, 500),
      importance: candidate.importance,
      sourceConversationId: ctx.sourceConversationId,
      sourceMessageId: ctx.sourceMessageId,
      scope: ctx.scope,
      assistantId: ctx.assistantId,
      source: kind === 'constraint' ? 'realtime' : ctx.source,
      pinned: candidate.pinned ?? false,
      confidence: candidate.confidence ?? 1,
      subjectKey: candidate.subjectKey ?? null,
      ttlAt: ctx.ttlAt ?? null,
      verificationStatus: 'unverified',
      evidence,
    };

    if (decision.action === 'merge' && decision.targetId) {
      const existing = repo.findById(decision.targetId);
      if (existing) return merge(existing, fields, effectiveVector, actor);
    }
    if (decision.action === 'supersede' && decision.targetId) {
      const previous = repo.findById(decision.targetId);
      if (previous) return supersede(previous, fields, effectiveVector, actor);
    }
    return create(fields, effectiveVector, actor);
  }

  function create(fields: MemoryAddFields, vector: number[] | null, actor: string): PersistResult {
    const memory = repo.add(fields);
    upsertMemoryFts(db, { id: Number(memory.id), content: memory.content });
    if (vector) upsertMemoryVector(db, { id: Number(memory.id), vector });
    repo.recordEvent(Number(memory.id), 'create', null, memory, actor);
    return { memory, action: 'create', replacedPrevious: null };
  }

  function merge(
    existing: Memory,
    fields: MemoryAddFields,
    vector: number[] | null,
    actor: string,
  ): PersistResult {
    const useCandidate = fields.content.length >= existing.content.length;
    const content = useCandidate ? fields.content : existing.content;
    const memory = repo.update(existing.id, {
      content,
      ...(fields.source === 'meeting' ? { source: 'meeting' as const } : {}),
      importance: Math.max(existing.importance, fields.importance),
      confidence: Math.max(existing.confidence, fields.confidence ?? 1),
      pinned: existing.pinned || fields.pinned === true,
      subjectKey: existing.subjectKey ?? fields.subjectKey ?? null,
      lastConfirmedAt: nowIso(),
    })!;
    upsertMemoryFts(db, { id: Number(memory.id), content: memory.content });
    if (vector && useCandidate) upsertMemoryVector(db, { id: Number(memory.id), vector });
    repo.recordEvent(Number(memory.id), 'merge', existing, memory, actor);
    return { memory, action: 'merge', replacedPrevious: null };
  }

  function supersede(
    previous: Memory,
    fields: MemoryAddFields,
    vector: number[] | null,
    actor: string,
  ): PersistResult {
    const result = repo.supersede(
      previous.id,
      {
        ...fields,
        source: fields.source === 'meeting' || previous.source === 'meeting'
          ? 'meeting'
          : fields.source,
        pinned: fields.pinned === true || previous.pinned,
        subjectKey: previous.subjectKey ?? fields.subjectKey ?? null,
      },
      actor,
    );
    if (!result) return create(fields, vector, actor);
    upsertMemoryFts(db, { id: Number(result.next.id), content: result.next.content });
    if (vector) upsertMemoryVector(db, { id: Number(result.next.id), vector });
    if (fields.scope === 'meeting') {
      // 同界取代：接收者集合已经完全一致；把授权复制到新版本，旧版本保留审计与历史来源。
      db.prepare(
        `INSERT OR IGNORE INTO meeting_memory_grants(memory_id,assistant_id,created_at)
         SELECT ?, assistant_id, created_at FROM meeting_memory_grants WHERE memory_id = ?`,
      ).run(result.next.id, previous.id);
    }
    if (previous.source === 'meeting' || fields.source === 'meeting') {
      // 新版本承接全部旧来源；sourceEventId 不变，唯一键防止重复复制。
      db.prepare(
        `INSERT OR IGNORE INTO meeting_memory_sources
           (id,memory_id,meeting_id,source_event_key,source_event_id,event_type,evidence_json,created_at)
         SELECT ? || ':' || id, ?, meeting_id, source_event_key, source_event_id,
                event_type, evidence_json, created_at
           FROM meeting_memory_sources WHERE memory_id = ?`,
      ).run(result.next.id, result.next.id, previous.id);
    }
    return { memory: result.next, action: 'supersede', replacedPrevious: result.previous };
  }

  return { persist };
}

export type MemoryPersister = ReturnType<typeof createMemoryPersister>;
