import type { DatabaseInstance } from '../client';
import {
  CHUNK_DETAIL_SELECT,
  mapChunkRows,
  type ChunkSearchResult,
  type RawChunkSearchRow,
} from '../chunk-detail';
import {
  VECTOR_TABLE,
  getVectorDimension,
  normalizeVector,
  type ChunkCandidate,
} from './vector-core';

/** vec0 全表向量数：KNN 的 k 在 JOIN 过滤前生效，回退重查时按全表规模放大 k */
function countStoredVectors(db: DatabaseInstance): number {
  const row = db.prepare(`SELECT COUNT(*) AS n FROM ${VECTOR_TABLE}`).get() as { n: number };
  return row.n;
}

/**
 * v7.70：防跨知识库候选饥饿——先按期望条数 k 查；目标库命中不足说明近邻被
 * 其他库占满，再按全表向量数重查并在外层 LIMIT 截断，保证目标库能取满。
 */
function searchWithKnnFallback<T>(
  db: DatabaseInstance,
  requested: number,
  query: (k: number) => T[],
): T[] {
  if (requested <= 0) return [];
  const first = query(requested);
  if (first.length >= requested) return first;
  const total = countStoredVectors(db);
  return total > requested ? query(total) : first;
}

/** 按知识库做 top-k 相似度检索 */
export function searchChunks(
  db: DatabaseInstance,
  params: { knowledgeBaseId: string; vector: number[]; k: number },
): ChunkSearchResult[] {
  const dimension = getVectorDimension(db);
  if (dimension === null) return [];
  const normalized = normalizeVector(params.vector);
  if (normalized.length !== dimension) {
    throw new Error(`查询向量维度 ${normalized.length} 与表维度 ${dimension} 不一致`);
  }
  const sql = `SELECT
         ${CHUNK_DETAIL_SELECT}, v.distance AS distance
       FROM ${VECTOR_TABLE} v
       JOIN document_chunks c ON c.id = v.rowid
       JOIN documents d ON d.id = c.document_id
       WHERE d.knowledge_base_id = @kbId AND v.embedding MATCH json(@vec) AND k = @k
       ORDER BY v.distance
       LIMIT @limit`;
  const rows = searchWithKnnFallback(db, params.k, (k) =>
    db
      .prepare(sql)
      .all({
        kbId: params.knowledgeBaseId,
        vec: JSON.stringify(normalized),
        k,
        limit: params.k,
      }) as RawChunkSearchRow[],
  );
  return mapChunkRows(rows);
}

/**
 * v1.3：向量候选召回——取 candidateN 个最近邻并按相似度阈值过滤。
 * 与 searchChunks 区别：候选池更大（默认 20）、只回 id/距离供融合阶段使用，
 * 由调用方做 RRF/重排，而非直接作为最终结果。
 */
export function recallVectorCandidates(
  db: DatabaseInstance,
  params: { knowledgeBaseId: string; vector: number[]; candidateN: number; minSimilarity?: number },
): ChunkCandidate[] {
  const dimension = getVectorDimension(db);
  if (dimension === null) return [];
  const normalized = normalizeVector(params.vector);
  if (normalized.length !== dimension) {
    throw new Error(`查询向量维度 ${normalized.length} 与表维度 ${dimension} 不一致`);
  }
  const sql = `SELECT v.rowid AS chunkId, v.distance AS distance
       FROM ${VECTOR_TABLE} v
       JOIN document_chunks c ON c.id = v.rowid
       JOIN documents d ON d.id = c.document_id
       WHERE d.knowledge_base_id = @kbId AND v.embedding MATCH json(@vec) AND k = @k
       ORDER BY v.distance
       LIMIT @limit`;
  const rows = searchWithKnnFallback(db, params.candidateN, (k) =>
    db
      .prepare(sql)
      .all({
        kbId: params.knowledgeBaseId,
        vec: JSON.stringify(normalized),
        k,
        limit: params.candidateN,
      }) as Array<{ chunkId: number; distance: number }>,
  );

  const minSim = params.minSimilarity ?? 0;
  return rows
    .map((row) => ({ chunkId: row.chunkId, distance: row.distance, similarity: 1 - row.distance / 2 }))
    .filter((row) => row.similarity >= minSim);
}

/** v1.3：分片向量扫描行（疑似重复文档检测：跨文档近邻聚合，不另发模型请求） */
export interface ChunkVectorScanRow {
  chunkId: number;
  documentId: string;
  ordinal: number;
  embedding: number[];
}

/**
 * vec0 虚表读出的 embedding 反序列化：写入走 json()（文本），读出为 float32
 * 小端 BLOB（Buffer）；单测内存库可能返回字符串或数组。BLOB 必须按 float32
 * 解码成 4 倍长度的数值数组，否则会把字节当分量（64 维 → 256 长度）。
 */
function deserializeEmbedding(raw: string | Uint8Array | number[]): number[] {
  if (typeof raw === 'string') return JSON.parse(raw) as number[];
  if (raw instanceof Uint8Array) {
    const view = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
    const out: number[] = [];
    for (let offset = 0; offset + 4 <= raw.byteLength; offset += 4) {
      out.push(view.getFloat32(offset, true));
    }
    return out;
  }
  return raw;
}

/**
 * v1.3：列出知识库分片向量，每文档最多 perDocCap 片（按 ordinal 取首部），
 * 供重复文档建议做跨文档 KNN 聚合。桌面文档规模下全量读取可接受。
 */
export function listChunkVectorsByKb(
  db: DatabaseInstance,
  knowledgeBaseId: string,
  perDocCap = 5,
): ChunkVectorScanRow[] {
  if (getVectorDimension(db) === null) return [];
  const rows = db
    .prepare(
      `SELECT c.id AS chunkId, c.document_id AS documentId, c.ordinal AS ordinal,
              v.embedding AS embedding
       FROM document_chunks c
       JOIN ${VECTOR_TABLE} v ON v.rowid = c.id
       JOIN documents d ON d.id = c.document_id
       WHERE d.knowledge_base_id = ?
       ORDER BY c.document_id, c.ordinal`,
    )
    .all(knowledgeBaseId) as Array<{
    chunkId: number;
    documentId: string;
    ordinal: number;
    embedding: string | Uint8Array | number[];
  }>;
  const perDoc = new Map<string, number>();
  const out: ChunkVectorScanRow[] = [];
  for (const row of rows) {
    const used = perDoc.get(row.documentId) ?? 0;
    if (used >= perDocCap) continue;
    perDoc.set(row.documentId, used + 1);
    out.push({
      chunkId: row.chunkId,
      documentId: row.documentId,
      ordinal: row.ordinal,
      embedding: deserializeEmbedding(row.embedding),
    });
  }
  return out;
}

/**
 * v1.3：按 chunk id 批量取详情（融合/重排后回查正文与出处）。
 * 返回顺序不保证与入参一致，由调用方按融合排名重排。
 */
export function listChunksByIds(
  db: DatabaseInstance,
  params: { knowledgeBaseId: string; chunkIds: number[] },
): ChunkSearchResult[] {
  if (params.chunkIds.length === 0) return [];
  const placeholders = params.chunkIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT ${CHUNK_DETAIL_SELECT}, 0 AS distance
       FROM document_chunks c JOIN documents d ON d.id = c.document_id
       WHERE d.knowledge_base_id = ? AND c.id IN (${placeholders})`,
    )
    .all(params.knowledgeBaseId, ...params.chunkIds) as RawChunkSearchRow[];
  return mapChunkRows(rows);
}

/**
 * v1.5：跨知识库按 chunk id 批量取详情（多库联合 RRF 后回查）。
 * chunk id 全局唯一（rowid），入参经各库召回融合后无需再按库过滤。
 */
export function listChunksByIdsGlobal(
  db: DatabaseInstance,
  params: { chunkIds: number[] },
): ChunkSearchResult[] {
  if (params.chunkIds.length === 0) return [];
  const placeholders = params.chunkIds.map(() => '?').join(',');
  const rows = db
    .prepare(
      `SELECT ${CHUNK_DETAIL_SELECT}, 0 AS distance
       FROM document_chunks c JOIN documents d ON d.id = c.document_id
       WHERE c.id IN (${placeholders})`,
    )
    .all(...params.chunkIds) as RawChunkSearchRow[];
  return mapChunkRows(rows);
}
