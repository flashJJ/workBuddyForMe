import type { DatabaseInstance } from '../../../client';
import type {
  SelfMemory,
  SelfMemoryKind,
  SelfMemorySource,
  SelfMemoryStatus,
} from '@wbfm/shared/types';
import { nowIso } from '../../ops/mappers';
import { mapSelfMemory, type SelfMemoryRow } from './self-mappers';

export interface SelfMemoryAddFields {
  selfKey: string;
  kind: SelfMemoryKind;
  content: string;
  importance?: number;
  confidence?: number;
  status?: SelfMemoryStatus;
  source?: SelfMemorySource;
  sourceConversationId?: string | null;
  sourceMessageId?: string | null;
  subjectKey?: string | null;
  occurredAt?: string | null;
  reviewRequired?: boolean;
}

export interface SelfMemoryUpdateFields {
  content?: string;
  importance?: number;
  confidence?: number;
  status?: SelfMemoryStatus;
  subjectKey?: string | null;
  reviewRequired?: boolean;
}

export interface SelfMemoryListOptions {
  status?: SelfMemoryStatus;
  kind?: SelfMemoryKind;
  limit?: number;
}

/** v5.9 面板分页：搜索 + 排序 + 偏移 */
export interface SelfMemoryPageOptions extends SelfMemoryListOptions {
  search?: string;
  sort?: 'recent' | 'importance';
  offset?: number;
}

export interface SelfMemoryPage {
  memories: SelfMemory[];
  total: number;
  nextOffset: number | null;
}

/** LIKE 通配符转义（配合 ESCAPE '\'） */
function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, (char) => `\\${char}`);
}

/** v5.8 自传体记忆仓储：第一人称记忆；与操作者 memories 表完全隔离。 */
export function createSelfMemoryRepository(db: DatabaseInstance) {
  return {
    add(fields: SelfMemoryAddFields): SelfMemory {
      const ts = nowIso();
      const result = db
        .prepare(
          `INSERT INTO avatar_self_memories
             (self_key, kind, content, importance, confidence, status, source,
              source_conversation_id, source_message_id, subject_key, occurred_at,
              recall_count, last_recalled_at, review_required, created_at, updated_at)
           VALUES
             (@selfKey, @kind, @content, @importance, @confidence, @status, @source,
              @sourceConversationId, @sourceMessageId, @subjectKey, @occurredAt,
              0, NULL, @reviewRequired, @ts, @ts)`,
        )
        .run({
          selfKey: fields.selfKey,
          kind: fields.kind,
          content: fields.content,
          importance: fields.importance ?? 0.5,
          confidence: fields.confidence ?? 0.6,
          status: fields.status ?? 'active',
          source: fields.source ?? 'extract',
          sourceConversationId: fields.sourceConversationId ?? null,
          sourceMessageId: fields.sourceMessageId ?? null,
          subjectKey: fields.subjectKey ?? null,
          occurredAt: fields.occurredAt ?? ts,
          reviewRequired: fields.reviewRequired ? 1 : 0,
          ts,
        });
      return this.findById(String(result.lastInsertRowid))!;
    },

    findById(id: string): SelfMemory | null {
      const row = db
        .prepare(`SELECT * FROM avatar_self_memories WHERE id = ?`)
        .get(Number(id)) as SelfMemoryRow | undefined;
      return row ? mapSelfMemory(row) : null;
    },

    list(selfKey: string, options: SelfMemoryListOptions = {}): SelfMemory[] {
      const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
      const conditions = ['self_key = @selfKey'];
      const payload: Record<string, unknown> = { selfKey, limit };
      if (options.status) {
        conditions.push('status = @status');
        payload.status = options.status;
      }
      if (options.kind) {
        conditions.push('kind = @kind');
        payload.kind = options.kind;
      }
      const rows = db
        .prepare(
          `SELECT * FROM avatar_self_memories
            WHERE ${conditions.join(' AND ')}
            ORDER BY importance DESC, created_at DESC
            LIMIT @limit`,
        )
        .all(payload) as SelfMemoryRow[];
      return rows.map(mapSelfMemory);
    },

    /** v5.9 面板分页：按状态/类别过滤，支持关键词搜索与两种排序 */
    listPage(selfKey: string, options: SelfMemoryPageOptions = {}): SelfMemoryPage {
      const limit = Math.min(Math.max(options.limit ?? 50, 1), 200);
      const offset = Math.max(options.offset ?? 0, 0);
      const conditions = ['self_key = @selfKey'];
      const payload: Record<string, unknown> = { selfKey, limit, offset };
      if (options.status) {
        conditions.push('status = @status');
        payload.status = options.status;
      }
      if (options.kind) {
        conditions.push('kind = @kind');
        payload.kind = options.kind;
      }
      const search = options.search?.trim();
      if (search) {
        conditions.push(`content LIKE @search ESCAPE '\\'`);
        payload.search = `%${escapeLike(search)}%`;
      }
      const where = conditions.join(' AND ');
      const order = options.sort === 'importance' ? 'importance DESC, id DESC' : 'id DESC';
      const totalRow = db
        .prepare(`SELECT COUNT(*) AS n FROM avatar_self_memories WHERE ${where}`)
        .get(payload) as { n: number };
      const rows = db
        .prepare(
          `SELECT * FROM avatar_self_memories
            WHERE ${where}
            ORDER BY ${order}
            LIMIT @limit OFFSET @offset`,
        )
        .all(payload) as SelfMemoryRow[];
      const nextOffset = offset + rows.length < totalRow.n ? offset + rows.length : null;
      return { memories: rows.map(mapSelfMemory), total: totalRow.n, nextOffset };
    },

    listRecentActive(selfKey: string, limit = 20): SelfMemory[] {      const rows = db
        .prepare(
          `SELECT * FROM avatar_self_memories
            WHERE self_key = ? AND status = 'active'
            ORDER BY id DESC LIMIT ?`,
        )
        .all(selfKey, Math.min(Math.max(limit, 1), 100)) as SelfMemoryRow[];
      return rows.map(mapSelfMemory);
    },

    /** v5.9 关系写入去重：同主体键任意状态只存在一条（归档/被取代也不复活） */
    findBySubject(selfKey: string, subjectKey: string): SelfMemory | null {
      const row = db
        .prepare(
          `SELECT * FROM avatar_self_memories
            WHERE self_key = ? AND subject_key = ?
            ORDER BY id DESC LIMIT 1`,
        )
        .get(selfKey, subjectKey) as SelfMemoryRow | undefined;
      return row ? mapSelfMemory(row) : null;
    },

    findActiveBySubject(selfKey: string, subjectKey: string): SelfMemory | null {      const row = db
        .prepare(
          `SELECT * FROM avatar_self_memories
            WHERE self_key = ? AND subject_key = ? AND status = 'active'
            ORDER BY id DESC LIMIT 1`,
        )
        .get(selfKey, subjectKey) as SelfMemoryRow | undefined;
      return row ? mapSelfMemory(row) : null;
    },

    /** 近 N 天同文去重（无 subjectKey 时的兜底） */
    findRecentByContent(selfKey: string, content: string, sinceIso: string): SelfMemory | null {
      const row = db
        .prepare(
          `SELECT * FROM avatar_self_memories
            WHERE self_key = ? AND content = ? AND created_at >= ?
            ORDER BY id DESC LIMIT 1`,
        )
        .get(selfKey, content, sinceIso) as SelfMemoryRow | undefined;
      return row ? mapSelfMemory(row) : null;
    },

    update(id: string, fields: SelfMemoryUpdateFields): SelfMemory | null {
      const columnMap: Record<keyof SelfMemoryUpdateFields, string> = {
        content: 'content',
        importance: 'importance',
        confidence: 'confidence',
        status: 'status',
        subjectKey: 'subject_key',
        reviewRequired: 'review_required',
      };
      const entries = Object.entries(fields).filter(([, value]) => value !== undefined);
      if (entries.length === 0) return this.findById(id);
      const assignments = entries.map(([key]) => `${columnMap[key as keyof SelfMemoryUpdateFields]} = @${key}`);
      const payload: Record<string, unknown> = { id: Number(id), updatedAt: nowIso() };
      for (const [key, value] of entries) {
        payload[key] = key === 'reviewRequired' ? (value ? 1 : 0) : value;
      }
      db.prepare(
        `UPDATE avatar_self_memories SET ${assignments.join(', ')}, updated_at = @updatedAt
           WHERE id = @id`,
      ).run(payload);
      return this.findById(id);
    },

    recordRecall(id: string): void {
      const ts = nowIso();
      db.prepare(
        `UPDATE avatar_self_memories
            SET recall_count = recall_count + 1, last_recalled_at = ?, updated_at = ?
          WHERE id = ?`,
      ).run(ts, ts, Number(id));
    },

    delete(id: string): boolean {
      return db.prepare(`DELETE FROM avatar_self_memories WHERE id = ?`).run(Number(id)).changes > 0;
    },

    countByStatus(selfKey: string): { total: number; candidates: number; active: number } {
      const rows = db
        .prepare(
          `SELECT status, COUNT(*) AS n FROM avatar_self_memories
            WHERE self_key = ? GROUP BY status`,
        )
        .all(selfKey) as Array<{ status: string; n: number }>;
      const pick = (status: string) => rows.find((row) => row.status === status)?.n ?? 0;
      return {
        total: rows.reduce((sum, row) => sum + row.n, 0),
        candidates: pick('candidate'),
        active: pick('active'),
      };
    },

    /** T1 候选到期归档：7 天未确认自动 archived */
    archiveStaleCandidates(selfKey: string, beforeIso: string): number {
      return db
        .prepare(
          `UPDATE avatar_self_memories
              SET status = 'archived', updated_at = ?
            WHERE self_key = ? AND status = 'candidate' AND created_at < ?`,
        )
        .run(nowIso(), selfKey, beforeIso).changes;
    },

    /** 重置：归档该形象的全部记忆（保留行，便于审计与导出） */
    archiveAll(selfKey: string): number {
      return db
        .prepare(
          `UPDATE avatar_self_memories
              SET status = 'archived', updated_at = ?
            WHERE self_key = ? AND status IN ('active', 'candidate')`,
        )
        .run(nowIso(), selfKey).changes;
    },

    maxId(selfKey: string): number | null {
      const row = db
        .prepare(`SELECT MAX(id) AS maxId FROM avatar_self_memories WHERE self_key = ?`)
        .get(selfKey) as { maxId: number | null };
      return row.maxId;
    },
  };
}
