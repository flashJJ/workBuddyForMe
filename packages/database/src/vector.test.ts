import { beforeEach, describe, expect, it } from 'vitest';
import { timestamps } from './utils/time';
import {
  createDatabase,
  deleteVectorsByDocument,
  ensureVectorTable,
  getVectorDimension,
  insertChunkVectors,
  listChunkVectorsByKb,
  normalizeVector,
  recallVectorCandidates,
  searchChunks,
  type DatabaseInstance,
} from './index';

/** 构造知识库→文档→分片夹具 */
function seedFixture(db: DatabaseInstance) {
  const ts = timestamps();
  db.prepare(
    `INSERT INTO knowledge_bases(id, name, description, chunk_size, chunk_overlap, created_at, updated_at)
     VALUES ('kb1', '测试库', '', 500, 80, @created_at, @updated_at)`,
  ).run(ts);
  db.prepare(
    `INSERT INTO documents(id, knowledge_base_id, filename, file_type, byte_size, content_hash,
       status, error_message, chunk_count, created_at, indexed_at)
     VALUES ('d1','kb1','a.md','.md',10,'h','indexed',NULL,3,@created_at,@created_at)`,
  ).run({ created_at: ts.created_at });
  const insertChunk = db.prepare(
    `INSERT INTO document_chunks(id, document_id, ordinal, content, char_start, char_end, created_at)
     VALUES (@id,'d1',@ordinal,@content,0,10,@created_at)`,
  );
  const chunks = [
    { id: 1, content: '苹果是一种水果' },
    { id: 2, content: '火车在铁轨上行驶' },
    { id: 3, content: '香蕉也是水果' },
  ];
  for (const [i, c] of chunks.entries()) {
    insertChunk.run({ ...ts, id: i + 1, ordinal: i, content: c.content });
  }
}

describe('向量存储与检索', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    db = createDatabase(':memory:');
    seedFixture(db);
  });

  it('建表维度记录与一致性检查', () => {
    expect(getVectorDimension(db)).toBeNull();
    ensureVectorTable(db, 3);
    expect(getVectorDimension(db)).toBe(3);
    expect(() => ensureVectorTable(db, 8)).toThrow(/维度冲突/);
  });

  it('归一化：零向量/非法值拒绝', () => {
    expect(() => normalizeVector([0, 0])).toThrow(/零向量/);
    expect(() => normalizeVector([1, Number.NaN])).toThrow(/非有限/);
    const n = normalizeVector([3, 4]);
    expect(Math.hypot(n[0]!, n[1]!)).toBeCloseTo(1);
  });

  it('top-k 检索顺序正确并附带文档元数据', () => {
    ensureVectorTable(db, 3);
    insertChunkVectors(db, [
      { id: 1, vector: [1, 0, 0] },
      { id: 2, vector: [0, 1, 0] },
      { id: 3, vector: [0.9, 0.1, 0] },
    ]);
    const results = searchChunks(db, { knowledgeBaseId: 'kb1', vector: [1, 0, 0], k: 2 });
    expect(results).toHaveLength(2);
    expect(results[0]!.chunkId).toBe(1);
    expect(results[0]!.distance).toBeCloseTo(0);
    expect(results[1]!.chunkId).toBe(3);
    expect(results[0]!.documentName).toBe('a.md');
  });

  it('查询维度不一致抛错；未建表时空结果', () => {
    expect(searchChunks(db, { knowledgeBaseId: 'kb1', vector: [1, 0], k: 2 })).toEqual([]);
    ensureVectorTable(db, 3);
    expect(() =>
      searchChunks(db, { knowledgeBaseId: 'kb1', vector: [1, 0], k: 2 }),
    ).toThrow(/维度/);
  });

  it('删除文档先清向量再级联删除分片', () => {
    ensureVectorTable(db, 3);
    insertChunkVectors(db, [
      { id: 1, vector: [1, 0, 0] },
      { id: 2, vector: [0, 1, 0] },
    ]);
    deleteVectorsByDocument(db, 'd1');
    expect(
      searchChunks(db, { knowledgeBaseId: 'kb1', vector: [1, 0, 0], k: 5 }),
    ).toHaveLength(0);
    db.prepare(`DELETE FROM documents WHERE id = 'd1'`).run();
    const count = db.prepare(`SELECT COUNT(*) AS n FROM document_chunks`).get() as { n: number };
    expect(count.n).toBe(0);
  });

  it('v7.70：跨库近邻噪声不挤占目标库候选（KNN 候选饥饿回退全表重查）', () => {
    // 噪声库：12 个与查询完全同向的分片；目标库 kb1 的分片与查询正交（全局排名靠后）
    db.prepare(
      `INSERT INTO knowledge_bases(id, name, description, chunk_size, chunk_overlap, created_at, updated_at)
       VALUES ('kb-noise', '噪声库', '', 500, 80, '2026-01-01', '2026-01-01')`,
    ).run();
    db.prepare(
      `INSERT INTO documents(id, knowledge_base_id, filename, file_type, byte_size, content_hash,
         status, error_message, chunk_count, created_at, indexed_at)
       VALUES ('d-noise','kb-noise','noise.md','.md',10,'hn','indexed',NULL,12,'2026-01-01',NULL)`,
    ).run();
    const insertNoise = db.prepare(
      `INSERT INTO document_chunks(id, document_id, ordinal, content, char_start, char_end, created_at)
       VALUES (?, 'd-noise', ?, ?, 0, 10, '2026-01-01')`,
    );
    for (let i = 0; i < 12; i += 1) insertNoise.run(100 + i, i, `噪声${i}`);
    ensureVectorTable(db, 3);
    insertChunkVectors(db, [
      { id: 1, vector: [0, 1, 0] },
      { id: 2, vector: [0, 1, 0] },
      { id: 3, vector: [0, 1, 0] },
      ...Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, vector: [1, 0, 0] })),
    ]);

    const hits = searchChunks(db, { knowledgeBaseId: 'kb1', vector: [1, 0, 0], k: 2 });
    expect(hits).toHaveLength(2);
    expect(hits.every((hit) => [1, 2, 3].includes(hit.chunkId))).toBe(true);

    const candidates = recallVectorCandidates(db, {
      knowledgeBaseId: 'kb1',
      vector: [1, 0, 0],
      candidateN: 2,
    });
    expect(candidates).toHaveLength(2);
    expect(candidates.every((hit) => [1, 2, 3].includes(hit.chunkId))).toBe(true);
  });

  it('listChunkVectorsByKb 读出的 embedding 恢复写入维度并可回喂 KNN（vec0 BLOB float32 解码）', () => {
    ensureVectorTable(db, 3);
    insertChunkVectors(db, [
      { id: 1, vector: [1, 0, 0] },
      { id: 2, vector: [0, 1, 0] },
      { id: 3, vector: [0, 0, 1] },
    ]);
    const rows = listChunkVectorsByKb(db, 'kb1');
    expect(rows).toHaveLength(3);
    for (const row of rows) {
      expect(row.embedding).toHaveLength(3);
      expect(Math.hypot(row.embedding[0]!, row.embedding[1]!, row.embedding[2]!)).toBeCloseTo(1);
    }
    // 重复文档检测的闭环：扫描行向量直接作为 KNN 查询，不再报维度不一致
    const neighbors = recallVectorCandidates(db, {
      knowledgeBaseId: 'kb1',
      vector: rows[0]!.embedding,
      candidateN: 2,
    });
    expect(neighbors[0]!.chunkId).toBe(1);
    expect(neighbors[0]!.similarity).toBeCloseTo(1);
  });
});
