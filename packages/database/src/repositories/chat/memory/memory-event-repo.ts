import type { MemoryKind } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../../client';
import { nowIso } from '../../ops/mappers';

export interface MemoryEventRow {
  id: number;
  action: string;
  actor: string;
  createdAt: string;
}

/** v5.5：变更追溯用的记忆事件（带记忆可见性与来源字段） */
export interface MemoryChangeEventRow {
  id: number;
  memoryId: string;
  action: string;
  actor: string;
  createdAt: string;
  kind: MemoryKind;
  content: string;
  sourceConversationId: string | null;
  sourceMessageId: string | null;
  version: number;
}

/**
 * v2.26 记忆审计流水：create/merge/update/supersede/archive/restore/delete。
 * 审计写入与主写入同事务（由 memory-repo 在事务内调用），失败可随主写入一起回滚。
 */
export function createMemoryEventRepository(db: DatabaseInstance) {
  return {
    record(
      memoryId: number,
      action: string,
      before: unknown,
      after: unknown,
      actor = 'system',
    ): void {
      db.prepare(
        `INSERT INTO memory_events(memory_id, action, before_json, after_json, actor, created_at)
         VALUES (?, ?, ?, ?, ?, ?)`,
      ).run(
        memoryId,
        action,
        before === null ? null : JSON.stringify(before),
        after === null ? null : JSON.stringify(after),
        actor,
        nowIso(),
      );
    },

    list(memoryId: string, limit = 20): MemoryEventRow[] {
      return db
        .prepare(
          `SELECT id, action, actor, created_at AS createdAt FROM memory_events
           WHERE memory_id = ? ORDER BY created_at DESC, id DESC LIMIT ?`,
        )
        .all(Number(memoryId), limit) as MemoryEventRow[];
    },

    /** v2.28：全局最近审计（统计卡展示，不按记忆过滤） */
    listRecent(limit = 5): MemoryEventRow[] {
      return db
        .prepare(
          `SELECT id, action, actor, created_at AS createdAt FROM memory_events
           ORDER BY created_at DESC, id DESC LIMIT ?`,
        )
        .all(limit) as MemoryEventRow[];
    },

    /**
     * v5.5：单助手的记忆变更流水（只读）。
     * memory_events 无 assistant_id，通过 JOIN memories 限定 global 或本助手，
     * 会话级记忆不在本版聚合内，避免跨助手泄露。
     */
    listChangesSince(assistantId: string, sinceIso: string, limit = 50): MemoryChangeEventRow[] {
      return db
        .prepare(
          `SELECT e.id AS id, e.memory_id AS memoryId, e.action AS action,
                  e.actor AS actor, e.created_at AS createdAt, m.kind AS kind,
                  m.content AS content,
                  m.source_conversation_id AS sourceConversationId,
                  m.source_message_id AS sourceMessageId, m.version AS version
             FROM memory_events e
             JOIN memories m ON m.id = e.memory_id
            WHERE e.created_at >= ?
              AND (m.scope = 'global' OR m.assistant_id = ?)
            ORDER BY e.created_at DESC, e.id DESC
            LIMIT ?`,
        )
        .all(sinceIso, assistantId, limit)
        .map((row) => {
          const value = row as Record<string, unknown>;
          return {
            id: Number(value.id),
            memoryId: String(value.memoryId),
            action: String(value.action),
            actor: String(value.actor),
            createdAt: String(value.createdAt),
            kind: value.kind as MemoryKind,
            content: String(value.content),
            sourceConversationId:
              value.sourceConversationId === null ? null : String(value.sourceConversationId),
            sourceMessageId:
              value.sourceMessageId === null ? null : String(value.sourceMessageId),
            version: Number(value.version),
          };
        });
    },

    /** v2.26 P2 线上计数：用户主动纠正（编辑/归档/恢复/删除）的审计条数 */
    countUserCorrections(): number {
      return this.countByAction(['update', 'archive', 'restore', 'delete'], 'user');
    },

    /** v4.21：按动作计数（在线事件 + 已轮转聚合），支持单动作或动作组 */
    countByAction(action: string | string[], actor = 'user'): number {
      const actions = Array.isArray(action) ? action : [action];
      const placeholders = actions.map(() => '?').join(', ');
      const live = db
        .prepare(
          `SELECT COUNT(*) AS n FROM memory_events
            WHERE actor = ? AND action IN (${placeholders})`,
        )
        .get(actor, ...actions) as { n: number };
      const rolled = db
        .prepare(
          `SELECT COALESCE(SUM(count), 0) AS n FROM memory_event_rollups
            WHERE actor = ? AND action IN (${placeholders})`,
        )
        .get(actor, ...actions) as { n: number };
      return live.n + rolled.n;
    },

    /**
     * v2.28 P1：单事务「聚合过期事件 → UPSERT 计数 → 删除原文」。
     * 聚合键为 (action, actor)，返回删除条数与聚合键数，供结构化日志核对。
     */
    rollupBefore(cutoff: string): { deleted: number; keys: number } {
      const run = db.transaction(() => {
        const groups = db
          .prepare(
            `SELECT action, actor, COUNT(*) AS n FROM memory_events
              WHERE created_at < ? GROUP BY action, actor`,
          )
          .all(cutoff) as Array<{ action: string; actor: string; n: number }>;
        if (groups.length === 0) return { deleted: 0, keys: 0 };
        const upsert = db.prepare(
          `INSERT INTO memory_event_rollups(action, actor, count) VALUES (?, ?, ?)
           ON CONFLICT(action, actor) DO UPDATE SET count = count + excluded.count`,
        );
        for (const group of groups) upsert.run(group.action, group.actor, group.n);
        const deleted = db
          .prepare(`DELETE FROM memory_events WHERE created_at < ?`)
          .run(cutoff).changes;
        return { deleted, keys: groups.length };
      });
      return run();
    },

    deleteAll(): void {
      db.transaction(() => {
        db.prepare(`DELETE FROM memory_events`).run();
        db.prepare(`DELETE FROM memory_event_rollups`).run();
      })();
    },
  };
}

export type MemoryEventRepository = ReturnType<typeof createMemoryEventRepository>;
