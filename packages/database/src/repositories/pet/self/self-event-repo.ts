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

    /**
     * 按动作精确取最近若干条（新→旧）。
     * 冷却评估等逻辑不能被高频 blocked 记录挤出窗口，故不共用 list 的通用上限。
     */
    listByActions(
      selfKey: string,
      actions: readonly SelfEventAction[],
      limit = 200,
    ): SelfEvent[] {
      if (actions.length === 0) return [];
      const placeholders = actions.map(() => '?').join(', ');
      const rows = db
        .prepare(
          `SELECT * FROM avatar_self_events
            WHERE self_key = ? AND action IN (${placeholders})
            ORDER BY id DESC LIMIT ?`,
        )
        .all(selfKey, ...actions, Math.min(Math.max(limit, 1), 500)) as SelfEventRow[];
      return rows.map(mapSelfEvent);
    },

    /** v5.10：按动作与时间窗计数（额度/去重不再依赖最近 200 条） */
    countSince(selfKey: string, actions: readonly SelfEventAction[], sinceIso: string): number {
      if (actions.length === 0) return 0;
      const placeholders = actions.map(() => '?').join(', ');
      const row = db
        .prepare(
          `SELECT COUNT(*) AS n FROM avatar_self_events
            WHERE self_key = ? AND created_at >= ? AND action IN (${placeholders})`,
        )
        .get(selfKey, sinceIso, ...actions) as { n: number };
      return row.n;
    },

    /** v5.10：一组动作在时间窗内的最近一条时间 */
    latestSince(selfKey: string, actions: readonly SelfEventAction[], sinceIso: string): string | null {
      if (actions.length === 0) return null;
      const placeholders = actions.map(() => '?').join(', ');
      const row = db
        .prepare(
          `SELECT MAX(created_at) AS at FROM avatar_self_events
            WHERE self_key = ? AND created_at >= ? AND action IN (${placeholders})`,
        )
        .get(selfKey, sinceIso, ...actions) as { at: string | null };
      return row.at;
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
