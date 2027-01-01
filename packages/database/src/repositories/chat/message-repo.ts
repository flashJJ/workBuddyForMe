import type { DatabaseInstance } from '../../client';
import type { Citation, ContentPart, Message, ToolTraceEntry } from '@wbfm/shared/types';
import type { MessageFeedback } from '@wbfm/shared/constants';
import { newId, nowIso, mapMessage, type MessageRow } from '../ops/mappers';
import { registerMessageAttachmentRefs } from './attachment-ref-repo';
import {
  parseStoredContentParts,
  type MessageAddFields,
  type MessageUsage,
} from './message-repo-types';

export type { MessageAddFields, MessageUsage } from './message-repo-types';

export function createMessageRepository(db: DatabaseInstance) {
  return {
    add(fields: MessageAddFields): Message {
      const id = newId();
      const ts = nowIso();
      db.prepare(
        `INSERT INTO messages
           (id, conversation_id, role, content, status, citations, tool_trace, content_parts,
            created_at)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      ).run(
        id,
        fields.conversationId,
        fields.role,
        fields.content,
        fields.status,
        JSON.stringify(fields.citations ?? []),
        JSON.stringify(fields.toolTrace ?? []),
        JSON.stringify(fields.contentParts ?? []),
        ts,
      );
      // v2.33：图片片段登记 attachment_refs（删除侧由迁移触发器清理）
      registerMessageAttachmentRefs(db, id, fields.contentParts, ts);
      return this.findById(id)!;
    },

    findById(id: string): Message | null {
      const row = db.prepare(`SELECT * FROM messages WHERE id = ?`).get(id) as
        | MessageRow
        | undefined;
      return row ? mapMessage(row) : null;
    },

    /** v2.21：按会话集合汇总 token（会话树预算用；空集合返回 0） */
    sumTokensForConversations(conversationIds: readonly string[]): number {
      if (conversationIds.length === 0) return 0;
      const placeholders = conversationIds.map(() => '?').join(',');
      const row = db
        .prepare(
          `SELECT COALESCE(SUM(total_tokens), 0) AS total FROM messages
           WHERE conversation_id IN (${placeholders})`,
        )
        .get(...conversationIds) as { total: number };
      return row.total;
    },

    /** v2.33：引用回填扫描用，只取 id/content_parts/created_at，不加载正文 */
    listContentParts(): Array<{ id: string; contentParts: ContentPart[]; createdAt: string }> {
      const rows = db
        .prepare(
          `SELECT id, content_parts, created_at FROM messages
           WHERE content_parts IS NOT NULL AND content_parts != '[]'`,
        )
        .all() as Array<{ id: string; content_parts: string; created_at: string }>;
      return rows.map((row) => ({
        id: row.id,
        contentParts: parseStoredContentParts(row.content_parts),
        createdAt: row.created_at,
      }));
    },

    /** v2.34：备份导出用，全量读取单会话消息（不受分页上限影响） */
    listAllByConversation(conversationId: string): Message[] {
      return (
        db
          .prepare(
            `SELECT * FROM messages WHERE conversation_id = ?
             ORDER BY created_at ASC, rowid ASC`,
          )
          .all(conversationId) as MessageRow[]
      ).map(mapMessage);
    },

    listByConversation(conversationId: string, limit = 200): Message[] {
      return (
        db
          .prepare(
            `SELECT * FROM messages WHERE conversation_id = ? ORDER BY created_at ASC, rowid ASC LIMIT ?`,
          )
          .all(conversationId, limit) as MessageRow[]
      ).map(mapMessage);
    },

    /** 取最近 n 条（按时间正序返回，便于直接拼 prompt 上下文） */
    lastN(conversationId: string, n: number): Message[] {
      const rows = db
        .prepare(
          `SELECT * FROM (
             SELECT *, rowid AS _rowid FROM messages
             WHERE conversation_id = ? AND status != 'error'
             ORDER BY created_at DESC, rowid DESC LIMIT ?
           ) ORDER BY created_at ASC, _rowid ASC`,
        )
        .all(conversationId, n) as MessageRow[];
      return rows.map(mapMessage);
    },

    /**
     * v0.5：跳过最早 skip 条（已折叠进摘要的消息）后，取最近 n 条（时间正序）。
     * skip 为 conversations.summary_turns。
     * 注意不能用 DESC + OFFSET（那会跳过最新消息）：以「第 skip 条最旧消息」的
     * rowid 为阈值（rowid > 阈值），再取阈值之后的最新 n 条；skip=0 不加阈值；
     * skip >= 总条数时阈值为最后一条（或 NULL），结果为空。
     */
    lastNAfter(conversationId: string, skip: number, n: number): Message[] {
      const threshold =
        skip > 0
          ? `AND rowid > (
               SELECT rowid FROM messages
               WHERE conversation_id = @cid AND status != 'error'
               ORDER BY created_at ASC, rowid ASC LIMIT 1 OFFSET @skipMinusOne
             )`
          : '';
      const rows = db
        .prepare(
          `SELECT * FROM (
             SELECT *, rowid AS _rowid FROM messages
             WHERE conversation_id = @cid AND status != 'error' ${threshold}
             ORDER BY created_at DESC, rowid DESC LIMIT @n
           ) ORDER BY created_at ASC, _rowid ASC`,
        )
        .all({ cid: conversationId, skipMinusOne: skip - 1, n }) as MessageRow[];
      return rows.map(mapMessage);
    },

    /** 流式结束后写回完整内容、状态与 token 用量；citations 提供时一并持久化 */
    complete(
      id: string,
      content: string,
      usage: MessageUsage | null,
      citations?: Citation[],
    ): void {
      if (citations !== undefined) {
        db.prepare(
          `UPDATE messages SET
             content = ?, status = 'completed',
             prompt_tokens = ?, completion_tokens = ?, total_tokens = ?, citations = ?
           WHERE id = ?`,
        ).run(
          content,
          usage?.promptTokens ?? null,
          usage?.completionTokens ?? null,
          usage?.totalTokens ?? null,
          JSON.stringify(citations),
          id,
        );
        return;
      }
      db.prepare(
        `UPDATE messages SET
           content = ?, status = 'completed',
           prompt_tokens = ?, completion_tokens = ?, total_tokens = ?
         WHERE id = ?`,
      ).run(
        content,
        usage?.promptTokens ?? null,
        usage?.completionTokens ?? null,
        usage?.totalTokens ?? null,
        id,
      );
    },

    markError(id: string, code: string, message: string): void {
      db.prepare(
        `UPDATE messages SET status = 'error', error_code = ?, error_message = ? WHERE id = ?`,
      ).run(code, message, id);
    },

    /**
     * v7.70 REL-02：启动收敛——强杀/崩溃遗留的流式助手占位消息没有终态，
     * 统一收敛为可重试的 error（不伪造完成，也不删除消息）。
     */
    failInterruptedStreaming(): number {
      return db
        .prepare(
          `UPDATE messages
              SET status = 'error', error_code = 'INTERRUPTED', error_message = ?
            WHERE role = 'assistant' AND status = 'streaming'`,
        )
        .run('应用重启，回答生成中断').changes;
    },

    /** 用户主动中断：保留已生成片段与已产生 usage，状态置 stopped */
    markStopped(id: string, content: string, usage?: MessageUsage | null): void {
      db.prepare(
        `UPDATE messages
         SET status = 'stopped', content = ?, prompt_tokens = ?, completion_tokens = ?, total_tokens = ?
         WHERE id = ?`,
      ).run(
        content,
        usage?.promptTokens ?? null,
        usage?.completionTokens ?? null,
        usage?.totalTokens ?? null,
        id,
      );
    },

    /** 流式结束后写回工具调用轨迹 */
    saveToolTrace(id: string, trace: ToolTraceEntry[]): void {
      db.prepare(`UPDATE messages SET tool_trace = ? WHERE id = ?`).run(
        JSON.stringify(trace),
        id,
      );
    },

    /** v0.5 P1-2：写入/取消消息反馈，返回更新后的消息（不存在为 null） */
    setFeedback(id: string, feedback: MessageFeedback | null): Message | null {
      db.prepare(
        `UPDATE messages SET feedback = ?, feedback_at = ? WHERE id = ?`,
      ).run(feedback, feedback ? nowIso() : null, id);
      return this.findById(id);
    },

    /**
     * 重新生成前置清理：删除某会话最后一条用户消息之后的所有助手消息。
     * 返回被删除条数（幂等：无尾随助手消息时为 0）。
     */
    deleteAssistantMessagesAfterLastUser(conversationId: string): number {
      const lastUser = db
        .prepare(
          `SELECT rowid AS rowid FROM messages
             WHERE conversation_id = ? AND role = 'user'
             ORDER BY created_at DESC, rowid DESC LIMIT 1`,
        )
        .get(conversationId) as { rowid: number } | undefined;
      if (!lastUser) return 0;
      return db
        .prepare(
          `DELETE FROM messages WHERE conversation_id = ? AND role = 'assistant' AND rowid > ?`,
        )
        .run(conversationId, lastUser.rowid).changes;
    },

    /** 取会话最后一条用户消息（重新生成时沿用文本与图片片段） */
    findLastUserMessage(conversationId: string): Message | null {
      const row = db
        .prepare(
          `SELECT * FROM messages
             WHERE conversation_id = ? AND role = 'user'
             ORDER BY created_at DESC, rowid DESC LIMIT 1`,
        )
        .get(conversationId) as MessageRow | undefined;
      return row ? mapMessage(row) : null;
    },

    /** 最近一条带 completion 用量的 completed 助手消息（v0.5 输出预留校准用） */
    lastAssistantUsage(conversationId: string): { completionTokens: number } | null {
      const row = db
        .prepare(
          `SELECT completion_tokens FROM messages
             WHERE conversation_id = ? AND role = 'assistant'
               AND status = 'completed' AND completion_tokens IS NOT NULL
             ORDER BY created_at DESC, rowid DESC LIMIT 1`,
        )
        .get(conversationId) as { completion_tokens: number } | undefined;
      return row ? { completionTokens: row.completion_tokens } : null;
    },
  };
}

export type MessageRepository = ReturnType<typeof createMessageRepository>;
