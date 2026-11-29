/**
 * v2.0 M2 events 轨 relationshipMilestones.json 恢复（备份 schema v6 追加负载）。
 * - v5 及更早归档缺文件按 0 降级；
 * - INSERT OR IGNORE 幂等（(self_key,milestone_key) 唯一索引兜底），不覆盖本机达成时间；
 * - v5.13：记录按 selfKey 归属；旧档只有 assistantId 时归入当前形象，id 重写；
 * - 助手不存在时 assistant_id 置空，里程碑本身仍保留；payload 宽容未知键。
 */
import {
  relationshipMilestoneRecordSchema,
  type RelationshipMilestoneRecord,
} from '@wbfm/shared/schemas';
import { ApiError } from '@wbfm/shared/errors';
import type { DatabaseInstance } from '@wbfm/database';

export interface MilestoneRestoreCounts {
  imported: number;
  skipped: number;
}

/** 解析 relationshipMilestones.json（损坏归档给出与其他轨一致的校验错误） */
export function readRelationshipMilestonesPayload(buf: Buffer): unknown[] {
  try {
    const parsed: unknown = JSON.parse(buf.toString('utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    throw new ApiError('VALIDATION_ERROR', 'relationshipMilestones.json 解析失败，归档可能已损坏');
  }
}

/** 旧档只有 assistantId：补齐 selfKey 并重写 id，避免与其他形象冲突 */
function normalizeEntry(raw: unknown, currentSelfKey: string): unknown {
  if (!raw || typeof raw !== 'object') return raw;
  const src = raw as Record<string, unknown>;
  const selfKey =
    typeof src.selfKey === 'string' && src.selfKey.trim() ? src.selfKey : currentSelfKey;
  const milestoneKey = typeof src.milestoneKey === 'string' ? src.milestoneKey : '';
  const id =
    typeof src.selfKey === 'string' && src.selfKey.trim()
      ? src.id
      : `milestone:${selfKey}:${milestoneKey}`;
  return { ...src, id, selfKey };
}

export function restoreRelationshipMilestones(
  db: DatabaseInstance,
  entries: unknown[],
  currentSelfKey: string,
): MilestoneRestoreCounts {
  const counts: MilestoneRestoreCounts = { imported: 0, skipped: 0 };
  const assistantExists = db.prepare(`SELECT 1 FROM assistants WHERE id = ?`);
  const insert = db.prepare(
    `INSERT OR IGNORE INTO relationship_milestones
       (id, self_key, assistant_id, milestone_key, achieved_at, payload_json)
     VALUES (@id, @selfKey, @assistantId, @milestoneKey, @achievedAt, @payloadJson)`,
  );
  for (const raw of entries) {
    const parsed = relationshipMilestoneRecordSchema.safeParse(
      normalizeEntry(raw, currentSelfKey),
    );
    if (!parsed.success) {
      counts.skipped++;
      continue;
    }
    const record: RelationshipMilestoneRecord = parsed.data;
    const assistantId =
      record.assistantId && assistantExists.get(record.assistantId) ? record.assistantId : null;
    try {
      const result = insert.run({
        id: record.id,
        selfKey: record.selfKey,
        assistantId,
        milestoneKey: record.milestoneKey,
        achievedAt: record.achievedAt,
        payloadJson: JSON.stringify(record.payload ?? {}),
      });
      if (result.changes > 0) counts.imported++;
      else counts.skipped++;
    } catch {
      // 其他约束失败：跳过该记录
      counts.skipped++;
    }
  }
  return counts;
}
