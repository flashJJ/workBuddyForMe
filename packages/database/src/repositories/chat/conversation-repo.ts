import type { DatabaseInstance } from '../../client';
import type { Conversation } from '@wbfm/shared/types';
import { newId, nowIso, mapConversation, type ConversationRow } from '../ops/mappers';

export interface ConversationCreateFields {
  assistantId: string;
  title?: string;
  /** v6.3 M4：work（默认）/ pet；v7.56：ops=桌宠指挥模式（窄语境只读诊断） */
  kind?: 'work' | 'pet' | 'ops';
  /** v7.40：所属项目（null/缺省=未分组；pet 恒为 null） */
  projectId?: string | null;
  pinned?: boolean;
  archivedAt?: string | null;
}

export interface ConversationListOptions {
  assistantId?: string;
  kind?: 'work' | 'pet' | 'ops';
  /** 省略=全部；null=仅未分组；字符串=指定项目 */
  projectId?: string | null;
  q?: string;
  includeArchived?: boolean;
  limit?: number;
  offset?: number;
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

export function createConversationRepository(db: DatabaseInstance) {
  return {
    create(fields: ConversationCreateFields): Conversation {
      const id = newId();
      const ts = nowIso();
      db.prepare(
        `INSERT INTO conversations
           (id, assistant_id, title, last_message_at, kind, project_id, pinned, archived_at,
            created_at, updated_at)
         VALUES (?, ?, ?, NULL, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        fields.assistantId,
        fields.title ?? '新会话',
        fields.kind ?? 'work',
        fields.projectId ?? null,
        fields.pinned ? 1 : 0,
        fields.archivedAt ?? null,
        ts,
        ts,
      );
      return this.findById(id)!;
    },

    findById(id: string): Conversation | null {
      const row = db.prepare(`SELECT * FROM conversations WHERE id = ?`).get(id) as
        | ConversationRow
        | undefined;
      return row ? mapConversation(row) : null;
    },

    /** 最近会话在前；无消息（last_message_at NULL）沉底 */
    /** v2.34：备份导出用，全量读取（不受列表分页上限影响） */
    listAll(): Conversation[] {
      const rows = db
        .prepare(`SELECT * FROM conversations ORDER BY created_at ASC, id ASC`)
        .all() as ConversationRow[];
      return rows.map(mapConversation);
    },

    /** v6.3 M4：可按 kind 过滤（工作台只列 work，私聊单独取） */
    list(assistantId?: string, limit = 100, kind?: 'work' | 'pet' | 'ops'): Conversation[] {
      const clauses: string[] = [];
      const params: Array<string | number> = [];
      if (assistantId) {
        clauses.push('assistant_id = ?');
        params.push(assistantId);
      }
      if (kind) {
        clauses.push('kind = ?');
        params.push(kind);
      }
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const rows = db
        .prepare(
          `SELECT * FROM conversations ${where}
           ORDER BY last_message_at IS NULL, last_message_at DESC, created_at DESC
           LIMIT ?`,
        )
        .all(...params, limit) as ConversationRow[];
      return rows.map(mapConversation);
    },

    /** v7.40：按项目 / 未分组 / 标题搜索 / 归档过滤 / 置顶优先 / 分页查询 */
    query(options: ConversationListOptions = {}): Conversation[] {
      const clauses: string[] = [];
      const params: Array<string | number> = [];
      if (options.assistantId) {
        clauses.push('assistant_id = ?');
        params.push(options.assistantId);
      }
      if (options.kind) {
        clauses.push('kind = ?');
        params.push(options.kind);
      }
      if (options.projectId === null) {
        clauses.push('project_id IS NULL');
      } else if (typeof options.projectId === 'string') {
        clauses.push('project_id = ?');
        params.push(options.projectId);
      }
      if (options.q?.trim()) {
        clauses.push("LOWER(title) LIKE LOWER(?) ESCAPE '\\'");
        params.push(`%${escapeLike(options.q.trim())}%`);
      }
      if (!options.includeArchived) clauses.push('archived_at IS NULL');
      const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
      const limit = Math.min(Math.max(options.limit ?? 100, 1), 200);
      const offset = Math.max(options.offset ?? 0, 0);
      const rows = db
        .prepare(
          `SELECT * FROM conversations ${where}
           ORDER BY pinned DESC, last_message_at IS NULL, last_message_at DESC, created_at DESC, id DESC
           LIMIT ? OFFSET ?`,
        )
        .all(...params, limit, offset) as ConversationRow[];
      return rows.map(mapConversation);
    },

    /** v6.3 M4：同助手的私聊会话（幂等复用；不存在返回 null） */
    findPet(assistantId: string): Conversation | null {
      const row = db
        .prepare(
          `SELECT * FROM conversations
            WHERE assistant_id = ? AND kind = 'pet'
            ORDER BY created_at ASC LIMIT 1`,
        )
        .get(assistantId) as ConversationRow | undefined;
      return row ? mapConversation(row) : null;
    },

    /** v5.10：除当前会话外最近一次发消息时间；可按助手过滤，无匹配返回 null */
    latestMessageAtExcept(conversationId: string | null, assistantId?: string): string | null {
      const row = assistantId
        ? (db
            .prepare(
              `SELECT MAX(last_message_at) AS at FROM conversations
                WHERE last_message_at IS NOT NULL AND id <> ? AND assistant_id = ?`,
            )
            .get(conversationId ?? '', assistantId) as { at: string | null })
        : (db
            .prepare(
              `SELECT MAX(last_message_at) AS at FROM conversations
                WHERE last_message_at IS NOT NULL AND id <> ?`,
            )
            .get(conversationId ?? '') as { at: string | null });
      return row.at;
    },

    rename(id: string, title: string): Conversation | null {
      db.prepare(`UPDATE conversations SET title = ?, updated_at = ? WHERE id = ?`).run(
        title,
        nowIso(),
        id,
      );
      return this.findById(id);
    },

    touch(id: string, when = nowIso()): void {
      db.prepare(
        `UPDATE conversations SET last_message_at = ?, updated_at = ? WHERE id = ?`,
      ).run(when, when, id);
    },

    /** v7.40：项目归属（null=移出项目） */
    setProject(id: string, projectId: string | null): Conversation | null {
      db.prepare('UPDATE conversations SET project_id = ?, updated_at = ? WHERE id = ?').run(
        projectId,
        nowIso(),
        id,
      );
      return this.findById(id);
    },

    setPinned(id: string, pinned: boolean): Conversation | null {
      db.prepare('UPDATE conversations SET pinned = ?, updated_at = ? WHERE id = ?').run(
        pinned ? 1 : 0,
        nowIso(),
        id,
      );
      return this.findById(id);
    },

    setArchivedAt(id: string, archivedAt: string | null): Conversation | null {
      db.prepare('UPDATE conversations SET archived_at = ?, updated_at = ? WHERE id = ?').run(
        archivedAt,
        nowIso(),
        id,
      );
      return this.findById(id);
    },

    /** v2.20：写会话级模型覆盖（null=清空，回落助手/系统默认） */
    setModelId(id: string, modelId: string | null): Conversation | null {
      db.prepare(`UPDATE conversations SET model_id = ?, updated_at = ? WHERE id = ?`).run(
        modelId,
        nowIso(),
        id,
      );
      return this.findById(id);
    },

    /** v0.5：写回递归摘要与累计折叠条数（自动压缩后调用） */
    updateSummary(id: string, summary: string, summaryTurns: number): Conversation | null {
      db.prepare(
        `UPDATE conversations SET summary = ?, summary_turns = ?, updated_at = ? WHERE id = ?`,
      ).run(summary, summaryTurns, nowIso(), id);
      return this.findById(id);
    },

    /** v7.41：未分组工作会话按助手统计（批量归入项目候选） */
    countUngroupedWorkByAssistant(): Array<{ assistantId: string; count: number }> {
      return db
        .prepare(
          `SELECT assistant_id AS assistantId, COUNT(*) AS count
             FROM conversations
            WHERE kind = 'work' AND project_id IS NULL AND archived_at IS NULL
            GROUP BY assistant_id
            ORDER BY count DESC, assistant_id ASC`,
        )
        .all() as Array<{ assistantId: string; count: number }>;
    },

    /** v7.41：未分组、未归档工作会话批量归入项目（不覆盖已归属；可按助手过滤） */
    assignUngroupedToProject(projectId: string, assistantId?: string | null): number {
      const params: Array<string | number> = [projectId, nowIso()];
      let sql = `UPDATE conversations SET project_id = ?, updated_at = ?
                  WHERE kind = 'work' AND project_id IS NULL AND archived_at IS NULL`;
      if (assistantId) {
        sql += ' AND assistant_id = ?';
        params.push(assistantId);
      }
      return db.prepare(sql).run(...params).changes;
    },

    delete(id: string): boolean {
      return db.prepare(`DELETE FROM conversations WHERE id = ?`).run(id).changes > 0;
    },
  };
}

export type ConversationRepository = ReturnType<typeof createConversationRepository>;
