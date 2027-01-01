/**
 * 备份恢复：各轨道的实际 DB 写入 SQL 函数。
 * 与 restore.ts 分离以通过 300 行门禁；v1.6 情绪轨另见 restore-emotion.ts。
 */

import { basename } from 'node:path';
import { createFtsChunkRepository, type DatabaseInstance } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { stagePlanSchema } from '@wbfm/shared/schemas';
import { restoreBranches } from '../branches/restore-branches';
import { restoreBranchEvents } from '../branches/restore-branch-events';

type DBRunResult = { changes: number; lastInsertRowid: number | bigint };

/** settings：INSERT ON CONFLICT DO UPDATE（upsert 语义） */
export function restoreSettings(db: DatabaseInstance, buf: Buffer): void {
  const raw = JSON.parse(buf.toString('utf-8')) as Record<string, unknown>;
  const stmt = db.prepare(
    `INSERT INTO settings_kv(key, value, updated_at) VALUES (?, ?, ?)
     ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at`,
  );
  const now = new Date().toISOString();
  const tx = db.transaction((pairs: Array<[string, unknown]>) => {
    for (const [k, v] of pairs) stmt.run(k, JSON.stringify(v), now);
  });
  tx(Object.entries(raw));
}

interface KbEntry {
  knowledgeBase: { id: string; name: string; description: string; chunkSize: number; chunkOverlap: number; createdAt: string; updatedAt: string };
  documents: Array<{
    document: { id: string; filename: string; fileType: string; byteSize: number; contentHash: string; status?: string; source?: string; sourceUrl?: string | null; chunkCount?: number; createdAt?: string; indexedAt?: string | null };
    chunks: Array<{ ordinal: number; content: string; charStart: number; charEnd: number; pageNo?: number | null; paragraphNo?: number | null }>;
  }>;
}

/** knowledge：INSERT OR IGNORE 幂等跳过；document 恢复后 status 设为 'pending'（向量需重建） */
export function restoreKnowledge(db: DatabaseInstance, buf: Buffer): { kb: { imported: number; skipped: number }; doc: { imported: number; skipped: number }; chunk: number } {
  const kbs = JSON.parse(buf.toString('utf-8')) as KbEntry[];
  let kbImported = 0, kbSkipped = 0, docImported = 0, docSkipped = 0, chunkImported = 0;

  const insertKb = db.prepare(
    `INSERT OR IGNORE INTO knowledge_bases(id, name, description, chunk_size, chunk_overlap, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertDoc = db.prepare(
    `INSERT OR IGNORE INTO documents(id, knowledge_base_id, filename, file_type, byte_size, content_hash, status, source, source_url, chunk_count, created_at, indexed_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertChunk = db.prepare(
    `INSERT INTO document_chunks(document_id, ordinal, content, char_start, char_end, page_no, paragraph_no, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  for (const entry of kbs) {
    const r = insertKb.run(entry.knowledgeBase.id, entry.knowledgeBase.name, entry.knowledgeBase.description,
      entry.knowledgeBase.chunkSize, entry.knowledgeBase.chunkOverlap, entry.knowledgeBase.createdAt, entry.knowledgeBase.updatedAt);
    if (r.changes > 0) kbImported++; else kbSkipped++;

    for (const d of entry.documents) {
      const doc = d.document;
      const docRow: DBRunResult = insertDoc.run(doc.id, entry.knowledgeBase.id, doc.filename, doc.fileType, doc.byteSize,
        doc.contentHash, 'pending', doc.source ?? 'upload', doc.sourceUrl ?? null,
        doc.chunkCount ?? d.chunks.length, doc.createdAt ?? new Date().toISOString(), null);
      if (docRow.changes > 0) {
        docImported++;
        const ts = new Date().toISOString();
        for (const c of d.chunks) {
          // v1.3 坐标随备份走；v1.2 旧归档无这两列，回落 null 不阻断恢复
          insertChunk.run(doc.id, c.ordinal, c.content, c.charStart, c.charEnd, c.pageNo ?? null, c.paragraphNo ?? null, ts);
          chunkImported++;
        }
      } else docSkipped++;
    }
  }
  // 分片级联不维护 chunks_fts：恢复后立即按现存分片重建全文索引，保证关键词通道可召回
  createFtsChunkRepository(db).rebuild();
  return { kb: { imported: kbImported, skipped: kbSkipped }, doc: { imported: docImported, skipped: docSkipped }, chunk: chunkImported };
}

interface ConvEntry {
  conversation: {
    id: string;
    assistantId: string;
    title: string;
    lastMessageAt?: string | null;
    /** v2.20：会话级模型（目标库模型不存在时回落 null） */
    modelId?: string | null;
    /** v2.20：阶段计划（可选；非法/缺失按 null 跳过） */
    stagePlan?: unknown;
    /** v6.3：会话类型；旧归档缺省 work */
    kind?: 'work' | 'pet';
    /** v7.40：项目归属 / 置顶 / 归档（旧归档缺省未分组 / 未置顶 / 未归档） */
    projectId?: string | null;
    pinned?: boolean;
    archivedAt?: string | null;
    createdAt: string;
    updatedAt: string;
  };
  messages: Array<{
    id: string;
    role: string;
    content: string;
    status: string;
    citations?: unknown;
    toolTrace?: unknown;
    contentParts?: unknown;
    feedback?: 'up' | 'down' | null;
    feedbackAt?: string | null;
    createdAt?: string;
  }>;
}

/**
 * conversations：幂等写入。
 * v2.34：增量模式下允许向已有会话追加新消息（会话头保持本机版本）；
 * 全量模式仍为「会话已存在即整段跳过」。
 * SQLite INSERT OR IGNORE 不忽略外键约束冲突，故先检查 assistant 是否存在。
 */
export function restoreConversations(
  db: DatabaseInstance,
  buf: Buffer,
  mode: 'full' | 'incremental' = 'full',
): { convs: { imported: number; skipped: number }; msgs: number } {
  const convs = JSON.parse(buf.toString('utf-8')) as ConvEntry[];
  let convImported = 0, convSkipped = 0, msgImported = 0;

  const assistantExists = db.prepare(`SELECT 1 FROM assistants WHERE id = ?`);
  const convExists = db.prepare(`SELECT 1 FROM conversations WHERE id = ?`);
  const modelExists = db.prepare(`SELECT 1 FROM models WHERE id = ?`);
  const projectExists = db.prepare(`SELECT 1 FROM projects WHERE id = ?`);
  const insertConv = db.prepare(
    `INSERT INTO conversations(id, assistant_id, title, last_message_at, model_id, kind, project_id, pinned, archived_at, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );
  const insertStagePlan = db.prepare(
    `INSERT OR IGNORE INTO conversation_stage_plans(conversation_id, plan_json, created_at, updated_at) VALUES (?, ?, ?, ?)`,
  );
  const insertMsg = db.prepare(
    `INSERT OR IGNORE INTO messages(id, conversation_id, role, content, status, citations, tool_trace, content_parts, feedback, feedback_at, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
  );

  for (const entry of convs) {
    const c = entry.conversation;
    // 先检查：assistant 必须存在（外键）；全量模式下会话已存在即跳过
    const hasAssistant = assistantExists.get(c.assistantId);
    const hasConv = convExists.get(c.id);
    if (!hasAssistant || (hasConv && mode === 'full')) { convSkipped++; continue; }

    if (!hasConv) {
      const modelId =
        typeof c.modelId === 'string' && modelExists.get(c.modelId) ? c.modelId : null;
      insertConv.run(
        c.id,
        c.assistantId,
        c.title,
        c.lastMessageAt ?? null,
        modelId,
        c.kind === 'pet' ? 'pet' : 'work',
        c.kind !== 'pet' && typeof c.projectId === 'string' && projectExists.get(c.projectId)
          ? c.projectId
          : null,
        c.pinned === true ? 1 : 0,
        typeof c.archivedAt === 'string' ? c.archivedAt : null,
        c.createdAt,
        c.updatedAt,
      );
      convImported++;

      // v2.20：非法/缺失阶段计划不阻断恢复；activeStep 不单独存储
      const plan = stagePlanSchema.safeParse(c.stagePlan);
      if (plan.success) {
        const ts = new Date().toISOString();
        insertStagePlan.run(c.id, JSON.stringify(plan.data), ts, ts);
      }
    } else {
      // 增量模式：会话头已存在，仅补录新消息
      convSkipped++;
    }

    for (const m of entry.messages) {
      const r: DBRunResult = insertMsg.run(m.id, c.id, m.role, m.content, m.status,
        JSON.stringify(m.citations ?? []), JSON.stringify(m.toolTrace ?? []), JSON.stringify(m.contentParts ?? []),
        m.feedback === 'up' || m.feedback === 'down' ? m.feedback : null,
        m.feedbackAt ?? null,
        m.createdAt ?? new Date().toISOString());
      if (r.changes > 0) msgImported++;
    }
  }
  return { convs: { imported: convImported, skipped: convSkipped }, msgs: msgImported };
}

interface AttMeta { id: string; filename: string; mimeType: string; byteSize: number; storagePath: string; contentHash: string; createdAt: string }

/** 附件落盘名必须为单层安全文件名，拒绝归档元数据携带路径穿越 */
function assertSafeStoragePath(storagePath: string, id: string): void {
  const safe =
    Boolean(storagePath) &&
    storagePath === basename(storagePath) &&
    /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(storagePath) &&
    !storagePath.includes('..');
  if (!safe) throw new ApiError('VALIDATION_ERROR', `归档附件存储路径非法：${id}`);
}

/** attachments：INSERT OR IGNORE 幂等跳过；二进制落盘在 restore.ts 主流程中完成 */
export function restoreAttachmentsMeta(db: DatabaseInstance, buf: Buffer): { imported: number; skipped: number } {
  const atts = JSON.parse(buf.toString('utf-8')) as AttMeta[];
  let imported = 0, skipped = 0;
  const insertAtt = db.prepare(
    `INSERT OR IGNORE INTO attachments(id, filename, mime_type, byte_size, storage_path, content_hash, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)`,
  );
  for (const a of atts) {
    assertSafeStoragePath(a.storagePath, a.id);
    const r: DBRunResult = insertAtt.run(a.id, a.filename, a.mimeType, a.byteSize, a.storagePath, a.contentHash, a.createdAt);
    if (r.changes > 0) imported++; else skipped++;
  }
  return { imported, skipped };
}

export interface SkillStateEntry {
  id: string;
  name: string;
  enabled: boolean;
  sourcePath: string;
  createdAt: string;
  updatedAt: string;
}

/**
 * skills_state：按 name 冲突时更新 enabled（保留本机行的 id/source_path），
 * 使跨机器恢复后内置技能的启停偏好也能落地（启动 reconcile 已用新 id 预登记同名行）。
 */
export function restoreSkillsState(db: DatabaseInstance, states: SkillStateEntry[]): number {
  const stmt = db.prepare(
    `INSERT INTO skills_state(id, name, enabled, source_path, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?)
     ON CONFLICT(name) DO UPDATE SET enabled = excluded.enabled, updated_at = excluded.updated_at`,
  );
  let imported = 0;
  for (const s of states) {
    stmt.run(s.id, s.name, s.enabled ? 1 : 0, s.sourcePath, s.createdAt, s.updatedAt);
    imported++;
  }
  return imported;
}

/** v2.21：会话轨先恢复会话，再恢复分支关联（缺 branches.json 时按 0） */
export function restoreConversationsTrack(
  db: DatabaseInstance,
  conversationsBuf: Buffer,
  branchesBuf?: Buffer,
  branchEventsBuf?: Buffer,
  mode: 'full' | 'incremental' = 'full',
): {
  convs: { imported: number; skipped: number };
  msgs: number;
  branches: { imported: number; skipped: number };
  branchEvents: { imported: number; skipped: number };
} {
  const conversations = restoreConversations(db, conversationsBuf, mode);
  const branches = branchesBuf ? restoreBranches(db, branchesBuf) : { imported: 0, skipped: 0 };
  // v2.22：事件依赖分支关联已落库，缺失分支的事件会被跳过
  const branchEvents = branchEventsBuf
    ? restoreBranchEvents(db, branchEventsBuf)
    : { imported: 0, skipped: 0 };
  return { ...conversations, branches, branchEvents };
}
