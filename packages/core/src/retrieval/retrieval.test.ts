import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { assistantCreateSchema } from '@wbfm/shared/schemas';
import {
  createDatabase,
  createDocumentRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '../secrets/cipher';
import { createAssistantsService } from '../services/assistant/assistant-service';
import { createIngestionPipeline } from '../ingestion/ingestion-pipeline';
import { createRetrievalService } from './retrieval-service';
import { createRagRetriever, createScopedKnowledgeRetriever } from './rag-retriever';
import { formatContextBlock, toCitableChunks, toCitations } from './context-formatter';
import { createRetrievalSeeder } from './retrieval-test-fixtures';

const encoder = new TextEncoder();

describe('检索与 RAG 编排（TR-17.1）', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  let fetchMock: ReturnType<typeof vi.fn>;
  let seeder: ReturnType<typeof createRetrievalSeeder>;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-t17-')));
    db = createDatabase(':memory:');
    cipher = createWebCipher();
    fetchMock = vi.fn();
    vi.stubGlobal('fetch', fetchMock);
    seeder = createRetrievalSeeder({ db, cipher, fetchMock });
  });

  afterEach(() => {
    vi.unstubAllGlobals();
    db.close();
    resetDataRootForTest();
  });

  it('query embedding → top-k 按距离排序，空查询/未配置模型安全退化', async () => {
    const kbId = await seeder.seedIndex();

    const hits = await createRetrievalService({ db, cipher }).retrieve({
      knowledgeBaseId: kbId,
      query: '苹果是什么颜色',
      topK: 2,
    });
    expect(hits).toHaveLength(2);
    expect(hits[0]!.content).toContain('苹果');
    expect(hits[0]!.distance).toBeLessThan(hits[1]!.distance);
    expect(hits[0]!.documentName).toBe('fruits.txt');

    expect(
      await createRetrievalService({ db, cipher }).retrieve({
        knowledgeBaseId: kbId,
        query: '   ',
      }),
    ).toEqual([]);
  });

  it('切换嵌入模型维度不一致：混合检索降级为关键词，纯向量路径返回空且不抛错', async () => {
    const kbId = await seeder.seedIndex(); // 旧索引为 2 维向量
    // 新嵌入模型返回 3 维查询向量
    fetchMock.mockImplementation(
      async () =>
        new Response(JSON.stringify({ data: [{ index: 0, embedding: [1, 0, 0] }] }), {
          status: 200,
        }),
    );
    const retrieval = createRetrievalService({ db, cipher });

    const hits = await retrieval.retrieve({ knowledgeBaseId: kbId, query: '苹果' });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0]!.content).toContain('苹果');

    expect(
      await retrieval.retrieve(
        { knowledgeBaseId: kbId, query: '苹果' },
        { hybridEnabled: false },
      ),
    ).toEqual([]);
  });

  it('v7.70：查询向量生成失败时混合检索降级关键词返回结果，纯向量路径仍返回空', async () => {
    const kbId = await seeder.seedIndex();
    fetchMock.mockImplementation(async () => {
      throw new Error('embed service down');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const retrieval = createRetrievalService({ db, cipher });
      const hits = await retrieval.retrieve({ knowledgeBaseId: kbId, query: '苹果' });
      expect(hits.length).toBeGreaterThan(0);
      expect(hits[0]!.content).toContain('苹果');
      expect(await retrieval.retrieve({ knowledgeBaseId: kbId, query: '苹果' }, { hybridEnabled: false })).toEqual([]);
    } finally {
      warn.mockRestore();
    }
  });

  it('retrieveMany：跨多库一次融合召回，空库数组零成本返回 []', async () => {
    const kb1 = await seeder.seedIndex();
    const kb2 = await seeder.seedSecondKb();

    const retrieval = createRetrievalService({ db, cipher });
    expect(await retrieval.retrieveMany({ knowledgeBaseIds: [], query: '年假' })).toEqual([]);

    // 两库各约 2 个分片，默认上限 8：融合结果同时覆盖两个库的文档
    const hits = await retrieval.retrieveMany(
      { knowledgeBaseIds: [kb1, kb2], query: '年假 苹果' },
      { maxChunks: 8 },
    );
    expect(hits.length).toBeGreaterThan(0);
    const docs = new Set(hits.map((h) => h.documentName));
    expect(docs.has('fruits.txt')).toBe(true);
    expect(docs.has('vacation.txt')).toBe(true);

    // 单库过滤：只查 kb2 时不返回 kb1 文档
    const onlyKb2 = await retrieval.retrieveMany({ knowledgeBaseIds: [kb2], query: '年假' });
    expect(onlyKb2.every((h) => h.documentName === 'vacation.txt')).toBe(true);
  });

  it('RAG 钩子：多库助手的引用跨库汇聚；无绑定返回 null', async () => {
    const kb1 = await seeder.seedIndex();
    const kb2 = await seeder.seedSecondKb();

    const assistants = createAssistantsService({ db, cipher });
    const assistant = assistants.create(
      assistantCreateSchema.parse({
        name: '双库助手',
        systemPrompt: '基于资料回答',
        knowledgeBaseIds: [kb1, kb2],
      }),
    );
    const rag = await createRagRetriever({ db, cipher })('年假 苹果', assistant);
    expect(rag).not.toBeNull();
    const citedDocs = new Set(rag!.citations.map((c) => c.documentName));
    expect(citedDocs.has('fruits.txt')).toBe(true);
    expect(citedDocs.has('vacation.txt')).toBe(true);

    const plain = assistants.list().find((a) => a.isBuiltin)!;
    expect(await createRagRetriever({ db, cipher })('任意', plain)).toBeNull();
  });

  it('RAG 钩子（单库）：组装 contextBlock 与 citations', async () => {
    const kbId = await seeder.seedIndex();
    const assistants = createAssistantsService({ db, cipher });
    const assistant = assistants.create(
      assistantCreateSchema.parse({ name: '库助手', systemPrompt: '基于资料回答', knowledgeBaseIds: [kbId] }),
    );
    const rag = await createRagRetriever({ db, cipher })('苹果', assistant);
    expect(rag).not.toBeNull();
    expect(rag!.contextBlock).toContain('[1] 来源：《fruits.txt》');
    expect(rag!.citations[0]).toMatchObject({
      documentName: 'fruits.txt',
      ordinal: 0,
    });
    expect(rag!.citations[0]!.snippet).toContain('苹果');
  });

  it('v2.19 表格分片检索：章节路径与表号/行范围进入检索结果与引用', async () => {
    const kbId = await seeder.seedIndex();
    const documentId = createDocumentRepository(db).create({
      knowledgeBaseId: kbId,
      filename: 'contract.md',
      fileType: '.md',
      byteSize: 1,
      contentHash: 'h-contract',
    }).id;
    await createIngestionPipeline({ db, cipher }).ingest({
      documentId,
      buffer: encoder.encode(`# 合同

## 付款条款

| 阶段 | 比例 |
| --- | --- |
| 首付 | 30% |
| 尾款 | 70% |
`),
    });

    const hits = await createRetrievalService({ db, cipher }).retrieve({
      knowledgeBaseId: kbId,
      query: '付款比例',
    });
    const tableHit = hits.find((hit) => hit.documentId === documentId && hit.blockKind === 'table');
    expect(tableHit).toBeDefined();
    expect(tableHit!.sectionPath).toEqual(['合同', '付款条款']);
    expect(tableHit!.tableNo).toBe(1);
    expect(tableHit!.tableRowStart).toBe(1);
    expect(tableHit!.tableRowEnd).toBe(2);

    const citation = toCitations(toCitableChunks([tableHit!]))[0]!;
    expect(citation).toMatchObject({
      sectionPath: ['合同', '付款条款'],
      tableNo: 1,
      tableRow: 1,
    });
    expect(citation.tableCell).toBeUndefined();

    const located = toCitations(toCitableChunks([tableHit!], '首付比例是多少'))[0]!;
    expect(located).toMatchObject({ tableNo: 1, tableRow: 1, tableCell: 'B2' });
  });

  it('格式化：长 snippet 截断，context 带编号', () => {
    const chunks = [
      {
        documentId: 'd1',
        documentName: '长文.md',
        ordinal: 3,
        content: 'a'.repeat(300),
        distance: 0.1,
        sourceUrl: null,
      },
    ];
    expect(toCitations(chunks)[0]!.snippet).toHaveLength(161);
    expect(formatContextBlock(chunks)).toContain('[1] 来源：《长文.md》片段 4');
  });

  it('v7.54 固定库检索回调：空集合零成本返回 []，非空绑定库集合并支持默认 topK', async () => {
    const kb1 = await seeder.seedIndex();
    const kb2 = await seeder.seedSecondKb();
    const deps = { db, cipher };

    const empty = createScopedKnowledgeRetriever(deps, []);
    expect(await empty('年假', 4)).toEqual([]);

    const scoped = createScopedKnowledgeRetriever(deps, [kb2]);
    const hits = await scoped('年假', 0);
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hit) => hit.documentName === 'vacation.txt')).toBe(true);

    const both = createScopedKnowledgeRetriever(deps, [kb1, kb2]);
    const merged = await both('年假 苹果', 4);
    expect(new Set(merged.map((hit) => hit.documentName))).toEqual(
      new Set(['fruits.txt', 'vacation.txt']),
    );
  });
});
