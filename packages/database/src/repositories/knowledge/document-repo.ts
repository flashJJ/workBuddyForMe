import type { DatabaseInstance } from '../../client';
import type { DocumentRecord } from '@wbfm/shared/types';
import type { DocumentSource, DocumentStatus } from '@wbfm/shared/constants';
import { newId, nowIso, mapDocument, type DocumentRow } from '../ops/mappers';

export interface DocumentCreateFields {
  knowledgeBaseId: string;
  filename: string;
  fileType: string;
  byteSize: number;
  contentHash: string;
  /** v0.3：来源默认本地上传；网页剪藏传 webpage + sourceUrl */
  source?: DocumentSource;
  sourceUrl?: string | null;
}

export type DocumentStatusPatch = Partial<{
  errorMessage: string | null;
  chunkCount: number;
  indexedAt: string | null;
  /** v2.29：解析成功时写入当前解析器版本 */
  parseVersion: number;
  /** v0.4：OCR 状态与引擎（null 可显式清除，如重置） */
  ocrStatus: DocumentRecord['ocrStatus'];
  ocrEngine: DocumentRecord['ocrEngine'];
}>;

export function createDocumentRepository(db: DatabaseInstance) {
  return {
    create(fields: DocumentCreateFields): DocumentRecord {
      const id = newId();
      const ts = nowIso();
      db.prepare(
        `INSERT INTO documents
           (id, knowledge_base_id, filename, file_type, byte_size, content_hash,
            status, source, source_url, error_message, chunk_count, created_at, indexed_at)
         VALUES (?, ?, ?, ?, ?, ?, 'pending', ?, ?, NULL, 0, ?, NULL)`,
      ).run(
        id,
        fields.knowledgeBaseId,
        fields.filename,
        fields.fileType,
        fields.byteSize,
        fields.contentHash,
        fields.source ?? 'upload',
        fields.sourceUrl ?? null,
        ts,
      );
      return this.findById(id)!;
    },

    findById(id: string): DocumentRecord | null {
      const row = db.prepare(`SELECT * FROM documents WHERE id = ?`).get(id) as
        | DocumentRow
        | undefined;
      return row ? mapDocument(row) : null;
    },

    findByHash(knowledgeBaseId: string, contentHash: string): DocumentRecord | null {
      const row = db
        .prepare(
          `SELECT * FROM documents WHERE knowledge_base_id = ? AND content_hash = ?`,
        )
        .get(knowledgeBaseId, contentHash) as DocumentRow | undefined;
      return row ? mapDocument(row) : null;
    },

    /** v1.3：同名替换查找（同库 + 同文件名 → 重传即替换该文档行） */
    findByFilename(knowledgeBaseId: string, filename: string): DocumentRecord | null {
      const row = db
        .prepare(
          `SELECT * FROM documents WHERE knowledge_base_id = ? AND filename = ?`,
        )
        .get(knowledgeBaseId, filename) as DocumentRow | undefined;
      return row ? mapDocument(row) : null;
    },

    /** v1.3：同名重传替换内容元数据（文档 id 不变，索引由摄取流水线重建） */
    replaceContent(
      id: string,
      patch: { fileType: string; byteSize: number; contentHash: string },
    ): void {
      db.prepare(
        `UPDATE documents SET file_type = @fileType, byte_size = @byteSize,
           content_hash = @contentHash, status = 'pending', error_message = NULL,
           chunk_count = 0, indexed_at = NULL, parse_version = 0 WHERE id = @id`,
      ).run({ id, ...patch });
    },

    /** v0.3 网页剪藏：按规范化来源 URL 去重（同库内不重复入库） */
    findBySourceUrl(knowledgeBaseId: string, sourceUrl: string): DocumentRecord | null {
      const row = db
        .prepare(
          `SELECT * FROM documents WHERE knowledge_base_id = ? AND source_url = ?`,
        )
        .get(knowledgeBaseId, sourceUrl) as DocumentRow | undefined;
      return row ? mapDocument(row) : null;
    },

    /** v4.18：q 只匹配文件名/来源/摘要，不读取正文、不触发解析 */
    listByKnowledgeBase(knowledgeBaseId: string, q?: string): DocumentRecord[] {
      const keyword = q?.trim();
      if (!keyword) {
        return (
          db
            .prepare(
              `SELECT * FROM documents WHERE knowledge_base_id = ? ORDER BY created_at DESC`,
            )
            .all(knowledgeBaseId) as DocumentRow[]
        ).map(mapDocument);
      }
      const pattern = `%${keyword.replace(/[\\%_]/g, '\\$&')}%`;
      return (
        db
          .prepare(
            `SELECT d.* FROM documents d
             LEFT JOIN document_summaries s ON s.document_id = d.id
             WHERE d.knowledge_base_id = ?
               AND (d.filename LIKE ? ESCAPE '\\'
                 OR d.source_url LIKE ? ESCAPE '\\'
                 OR s.tldr LIKE ? ESCAPE '\\')
             ORDER BY d.created_at DESC`,
          )
          .all(knowledgeBaseId, pattern, pattern, pattern) as DocumentRow[]
      ).map(mapDocument);
    },

    /** v2.29：批量重建候选——解析版本落后或无结构块，且不在上传/处理中 */
    listPendingReparse(knowledgeBaseId: string, currentParseVersion: number): DocumentRecord[] {
      return (
        db
          .prepare(
            `SELECT d.* FROM documents d
             WHERE d.knowledge_base_id = ?
               AND d.status IN ('indexed', 'partial', 'failed')
               AND (
                 d.parse_version < ?
                 OR NOT EXISTS (SELECT 1 FROM document_blocks b WHERE b.document_id = d.id)
               )
             ORDER BY d.created_at ASC`,
          )
          .all(knowledgeBaseId, currentParseVersion) as DocumentRow[]
      ).map(mapDocument);
    },

    setStatus(id: string, status: DocumentStatus, patch: DocumentStatusPatch = {}): void {
      db.prepare(
        `UPDATE documents SET
           status = @status,
           error_message = COALESCE(@errorMessage, error_message),
           chunk_count = COALESCE(@chunkCount, chunk_count),
           indexed_at = COALESCE(@indexedAt, indexed_at),
           parse_version = COALESCE(@parseVersion, parse_version),
           ocr_status = COALESCE(@ocrStatus, ocr_status),
           ocr_engine = COALESCE(@ocrEngine, ocr_engine)
         WHERE id = @id`,
      ).run({
        id,
        status,
        errorMessage: patch.errorMessage ?? null,
        chunkCount: patch.chunkCount ?? null,
        indexedAt: patch.indexedAt ?? null,
        parseVersion: patch.parseVersion ?? null,
        ocrStatus: patch.ocrStatus ?? null,
        ocrEngine: patch.ocrEngine ?? null,
      });
    },

    /**
     * v7.70 REL-01：启动收敛——上一进程遗留的编译 running 没有内存进度，
     * 标 failed 并写明可重新编译；queued 由重新入队自愈，不在这里改。
     */
    failInterruptedCompilations(): number {
      return db
        .prepare(
          `UPDATE documents
              SET compile_status = 'failed', compile_error = ?
            WHERE compile_status = 'running'`,
        )
        .run('进程中断，可重新编译').changes;
    },

    /**
     * v7.70 REL-01：启动收敛——上一进程遗留的 pending/processing 文档没有
     * 在途流水线，标 failed 让“重解析”入口恢复可用（不自动重跑，避免启动风暴）。
     */
    failInterruptedIngestions(): number {
      return db
        .prepare(
          `UPDATE documents
              SET status = 'failed', error_message = ?
            WHERE status IN ('pending', 'processing')`,
        )
        .run('进程中断，可重新解析').changes;
    },

    delete(id: string): boolean {
      return db.prepare(`DELETE FROM documents WHERE id = ?`).run(id).changes > 0;
    },
  };
}
