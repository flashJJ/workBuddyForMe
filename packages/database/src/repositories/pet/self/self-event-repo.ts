import type { DatabaseInstance } from '../../../client';
import type { SelfEvent, SelfEventAction, SelfEventActor } from '@wbfm/shared/types';
import { SELF_EVENT_RETENTION } from '@wbfm/shared/constants';
import { nowIso } from '../../ops/mappers';
import { mapSelfEvent, type SelfEventRow } from './self-mappers';

export interface SelfEventRecordFields {
  selfKey: string;
  actor: SelfEventActor;
  action: SelfEventAction;
  targetKind?: string | null;
  targetId?: string | null;
  summary?: string | null;
  /** 指定事件时间（测试/回填用；缺省当前时间） */
  createdAt?: string;
}

/** v5.8 自我审计仓储：只记摘要，不记消息正文；每 selfKey 保留最近 1000 条。 */
export function createSelfEventRepository(db: DatabaseInstance) {
  return {
    record(fields: SelfEventRecordFields): SelfEvent {
      const result = db
        .prepare(
          `INSERT INTO avatar_self_events
             (self_key, actor, action, target_kind, target_id, summary, created_at)
           VALUES (@selfKey, @actor, @action, @targetKind, @targetId, @summary, @ts)`,
        )
        .run({
          selfKey: fields.selfKey,
          actor: fields.actor,
          action: fields.action,
          targetKind: fields.targetKind ?? null,
          targetId: fields.targetId ?? null,
          summary: fields.summary ? fields.summary.slice(0, 120) : null,
          ts: fields.createdAt ?? nowIso(),
        });
      this.prune(fields.selfKey, SELF_EVENT_RETENTION);
      return this.findById(String(result.lastInsertRowid))!;
    },

    findById(id: string): SelfEvent | null {
      const row = db
        .prepare(`SELECT * FROM avatar_self_events WHERE id = ?`)
        .get(Number(id)) as SelfEventRow | undefined;
      return row ? mapSelfEvent(row) : null;
    },

    list(selfKey: string, limit = 50): SelfEvent[] {
      const rows = db
        .prepare(
          `SELECT * FROM avatar_self_events
            WHERE self_key = ? ORDER BY id DESC LIMIT ?`,
        )
        .all(selfKey, Math.min(Math.max(limit, 1), 200)) as SelfEventRow[];
      return rows.map(mapSelfEvent);
    },

    prune(selfKey: string, keep = SELF_EVENT_RETENTION): number {
      return db
        .prepare(
          `DELETE FROM avatar_self_events
            WHERE self_key = @selfKey
              AND id NOT IN (
                SELECT id FROM avatar_self_events
                 WHERE self_key = @selfKey ORDER BY id DESC LIMIT @keep
              )`,
        )
        .run({ selfKey, keep }).changes;
    },
  };
}
