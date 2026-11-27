import type { DatabaseInstance } from '../../../client';
import type {
  SelfReflection,
  SelfReflectionKind,
  SelfReflectionStatus,
} from '@wbfm/shared/types';
import { SELF_REFLECTION_RETENTION } from '@wbfm/shared/constants';
import { nowIso } from '../../ops/mappers';
import { mapSelfReflection, type SelfReflectionRow } from './self-mappers';

export interface SelfReflectionAddFields {
  selfKey: string;
  kind: SelfReflectionKind;
  summary: string;
  narrativeBefore?: string | null;
  narrativeAfter: string;
  narrativeVersion: number;
  status?: SelfReflectionStatus;
  memoryCount?: number;
  watermarkMemoryId?: string | null;
}

/** v5.8 反思仓储：叙事版本与回滚依据；每 selfKey 只保留最近 N 个版本。 */
export function createSelfReflectionRepository(db: DatabaseInstance) {
  return {
    add(fields: SelfReflectionAddFields): SelfReflection {
      const result = db
        .prepare(
          `INSERT INTO avatar_self_reflections
             (self_key, kind, summary, narrative_before, narrative_after, narrative_version,
              status, memory_count, watermark_memory_id, created_at)
           VALUES
             (@selfKey, @kind, @summary, @narrativeBefore, @narrativeAfter, @narrativeVersion,
              @status, @memoryCount, @watermarkMemoryId, @ts)`,
        )
        .run({
          selfKey: fields.selfKey,
          kind: fields.kind,
          summary: fields.summary,
          narrativeBefore: fields.narrativeBefore ?? null,
          narrativeAfter: fields.narrativeAfter,
          narrativeVersion: fields.narrativeVersion,
          status: fields.status ?? 'applied',
          memoryCount: fields.memoryCount ?? 0,
          watermarkMemoryId:
            fields.watermarkMemoryId === null || fields.watermarkMemoryId === undefined
              ? null
              : Number(fields.watermarkMemoryId),
          ts: nowIso(),
        });
      this.prune(fields.selfKey, SELF_REFLECTION_RETENTION);
      return this.findById(String(result.lastInsertRowid))!;
    },

    findById(id: string): SelfReflection | null {
      const row = db
        .prepare(`SELECT * FROM avatar_self_reflections WHERE id = ?`)
        .get(Number(id)) as SelfReflectionRow | undefined;
      return row ? mapSelfReflection(row) : null;
    },

    list(selfKey: string, limit = 20): SelfReflection[] {
      const rows = db
        .prepare(
          `SELECT * FROM avatar_self_reflections
            WHERE self_key = ? ORDER BY id DESC LIMIT ?`,
        )
        .all(selfKey, Math.min(Math.max(limit, 1), 100)) as SelfReflectionRow[];
      return rows.map(mapSelfReflection);
    },

    updateStatus(id: string, status: SelfReflectionStatus): SelfReflection | null {
      db.prepare(`UPDATE avatar_self_reflections SET status = ? WHERE id = ?`).run(status, Number(id));
      return this.findById(id);
    },

    /** 只保留最近 keep 条（按 id 倒序），更早的删除 */
    prune(selfKey: string, keep = SELF_REFLECTION_RETENTION): number {
      return db
        .prepare(
          `DELETE FROM avatar_self_reflections
            WHERE self_key = @selfKey
              AND id NOT IN (
                SELECT id FROM avatar_self_reflections
                 WHERE self_key = @selfKey ORDER BY id DESC LIMIT @keep
              )`,
        )
        .run({ selfKey, keep }).changes;
    },
  };
}
