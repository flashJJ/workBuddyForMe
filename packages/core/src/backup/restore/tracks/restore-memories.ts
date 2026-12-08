import { z } from 'zod';
import {
  MEMORY_KINDS,
  MEMORY_SCOPES,
  MEMORY_SOURCES,
  MEMORY_STATUSES,
  MEMORY_VERIFICATION_STATUSES,
  type MemoryKind,
  type MemoryScope,
  type MemorySource,
  type MemoryStatus,
  type MemoryVerificationStatus,
} from '@wbfm/shared/types';
import { upsertMemoryFts, type DatabaseInstance } from '@wbfm/database';

/** v2.6/v5.4：memories.json 恢复（验证三列缺失时默认 unverified）。 */

const memorySchema = z.object({
  id: z.string().regex(/^\d+$/),
  kind: z.enum([...MEMORY_KINDS] as [MemoryKind, ...MemoryKind[]]),
  content: z.string().min(1),
  importance: z.number().min(0).max(1),
  sourceConversationId: z.string().nullable().optional(),
  sourceMessageId: z.string().nullable().optional(),
  recallCount: z.number().int().min(0).optional(),
  status: z.enum([...MEMORY_STATUSES] as [MemoryStatus, ...MemoryStatus[]]).optional(),
  createdAt: z.string().min(1),
  updatedAt: z.string().min(1),
  lastAccessedAt: z.string().nullable().optional(),
  // v2.26：生命周期字段（旧档缺失时回落默认值）
  scope: z.enum([...MEMORY_SCOPES] as [MemoryScope, ...MemoryScope[]]).optional(),
  assistantId: z.string().nullable().optional(),
  source: z.enum([...MEMORY_SOURCES] as [MemorySource, ...MemorySource[]]).optional(),
  pinned: z.boolean().optional(),
  confidence: z.number().min(0).max(1).optional(),
  subjectKey: z.string().nullable().optional(),
  version: z.number().int().min(1).optional(),
  supersededBy: z.string().nullable().optional(),
  validFrom: z.string().nullable().optional(),
  validTo: z.string().nullable().optional(),
  ttlAt: z.string().nullable().optional(),
  lastConfirmedAt: z.string().nullable().optional(),
  // v5.4：验证三列
  verificationStatus: z
    .enum([...MEMORY_VERIFICATION_STATUSES] as [MemoryVerificationStatus, ...MemoryVerificationStatus[]])
    .optional(),
  evidence: z
    .array(
      z.object({
        type: z.enum([
          'message',
          'document',
          'note',
          'meeting_message',
          'meeting_conclusion',
          'meeting_action_item',
        ]),
        refId: z.string().min(1),
        excerpt: z.string().optional(),
        meetingId: z.string().optional(),
        seq: z.number().int().positive().optional(),
      }),
    )
    .nullable()
    .optional(),
  verifiedAt: z.string().nullable().optional(),
});

export function restoreMemories(
  db: DatabaseInstance,
  memories: unknown[],
  onImported?: (memoryId: string) => void,
): { imported: number; skipped: number } {
  const count = { imported: 0, skipped: 0 };
  const insertMemory = db.prepare(
    `INSERT OR IGNORE INTO memories(
       id, kind, content, importance, source_conversation_id, source_message_id,
       status, created_at, updated_at, last_accessed_at, recall_count,
       scope, assistant_id, source, pinned, confidence, subject_key, version,
       superseded_by, valid_from, valid_to, ttl_at, last_confirmed_at,
       verification_status, evidence_json, verified_at)
     VALUES (
       @id, @kind, @content, @importance, @sourceConversationId, @sourceMessageId,
       @status, @createdAt, @updatedAt, @lastAccessedAt, @recallCount,
       @scope, @assistantId, @source, @pinned, @confidence, @subjectKey, @version,
       @supersededBy, @validFrom, @validTo, @ttlAt, @lastConfirmedAt,
       @verificationStatus, @evidence, @verifiedAt)`,
  );

  // 保留 id / 来源 / 召回次数；向量不入档
  for (const raw of memories) {
    const parsed = memorySchema.safeParse(raw);
    if (!parsed.success) {
      count.skipped++;
      continue;
    }
    const d = parsed.data;
    if ((d.source ?? 'legacy') === 'meeting' && (d.scope ?? 'global') === 'global') {
      count.skipped++;
      continue;
    }
    try {
      const result = insertMemory.run({
        id: Number(d.id),
        kind: d.kind,
        content: d.content,
        importance: d.importance,
        sourceConversationId: d.sourceConversationId ?? null,
        sourceMessageId: d.sourceMessageId ?? null,
        status: d.status ?? 'active',
        createdAt: d.createdAt,
        updatedAt: d.updatedAt,
        lastAccessedAt: d.lastAccessedAt ?? null,
        recallCount: d.recallCount ?? 0,
        scope: d.scope ?? 'global',
        assistantId: d.assistantId ?? null,
        source: d.source ?? 'legacy',
        pinned: d.pinned ? 1 : 0,
        confidence: d.confidence ?? 1,
        subjectKey: d.subjectKey ?? null,
        version: d.version ?? 1,
        supersededBy: d.supersededBy ? Number(d.supersededBy) : null,
        validFrom: d.validFrom ?? null,
        validTo: d.validTo ?? null,
        ttlAt: d.ttlAt ?? null,
        lastConfirmedAt: d.lastConfirmedAt ?? null,
        verificationStatus: d.verificationStatus ?? 'unverified',
        evidence: d.evidence ? JSON.stringify(d.evidence) : null,
        verifiedAt: d.verifiedAt ?? null,
      });
      if (result.changes > 0) {
        count.imported++;
        onImported?.(d.id);
        // v2.26：恢复后同步关键词索引（向量不入档，语义召回需重新嵌入）
        upsertMemoryFts(db, { id: Number(d.id), content: d.content });
      } else count.skipped++;
    } catch {
      count.skipped++;
    }
  }
  return count;
}
