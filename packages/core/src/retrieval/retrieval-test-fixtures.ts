/** 检索与 RAG 编排测试夹具（批次 16 从 retrieval.test.ts 外提，守 260 行预警） */
import { vi } from 'vitest';
import {
  createDocumentRepository,
  createKnowledgeRepository,
  createModelRepository,
  createProviderRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import type { SecretCipher } from '../secrets/cipher';
import { createSettingsService } from '../services/settings/settings-service';
import { createIngestionPipeline } from '../ingestion/ingestion-pipeline';

const encoder = new TextEncoder();

export interface RetrievalSeederInput {
  db: DatabaseInstance;
  cipher: SecretCipher;
  fetchMock: ReturnType<typeof vi.fn>;
}

export function createRetrievalSeeder({ db, cipher, fetchMock }: RetrievalSeederInput) {
  async function seedIndex() {
    mockEmbeddings();
    const provider = createProviderRepository(db).create({
      name: '嵌入供应',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKeyCipher: '',
      enabled: true,
      sortOrder: 0,
    });
    const model = createModelRepository(db).create({
      providerId: provider.id,
      modelId: 'embed-test',
      capabilities: ['embedding'],
      contextWindow: null,
    });
    // 本文件专测检索管线，关闭 v1.3 自动编译避免编译产物影响断言
    createSettingsService({ db, cipher }).update({
      defaultEmbeddingModelId: model.id,
      autoCompile: false,
    });

    const kb = createKnowledgeRepository(db).create({
      name: '资料库',
      chunkSize: 200,
      chunkOverlap: 20,
    });
    const documentId = createDocumentRepository(db).create({
      knowledgeBaseId: kb.id,
      filename: 'fruits.txt',
      fileType: '.txt',
      byteSize: 1,
      contentHash: 'h1',
    }).id;
    const content = `${'苹果是红色的水果。'.repeat(14)}\n\n${'香蕉是黄色的水果。'.repeat(14)}`;
    await createIngestionPipeline({ db, cipher }).ingest({
      documentId,
      buffer: encoder.encode(content),
    });
    return kb.id;
  }

  /** 第二个库：制度文档（与 seedIndex 同 embedding mock，各产出约 2 个分片） */
  async function seedSecondKb() {
    const kb = createKnowledgeRepository(db).create({
      name: '制度库',
      chunkSize: 200,
      chunkOverlap: 20,
    });
    const documentId = createDocumentRepository(db).create({
      knowledgeBaseId: kb.id,
      filename: 'vacation.txt',
      fileType: '.txt',
      byteSize: 1,
      contentHash: 'h2',
    }).id;
    const content = '年假制度规定入职满一年可休年假五天。'.repeat(20);
    await createIngestionPipeline({ db, cipher }).ingest({
      documentId,
      buffer: encoder.encode(content),
    });
    return kb.id;
  }

  /** 摄入请求按分片数返回固定向量（偶数索引「苹果方向」，奇数正交方向）；查询为苹果方向 */
  function mockEmbeddings() {
    fetchMock.mockImplementation(async (_url: string, init?: RequestInit) => {
      const body = JSON.parse((init?.body as string) ?? '{}') as { input: string[] };
      const data =
        body.input.length === 1
          ? [{ index: 0, embedding: [1, 0] }]
          : body.input.map((_text, i) => ({
              index: i,
              embedding: i % 2 === 0 ? [1, 0] : [0, 1],
            }));
      return new Response(JSON.stringify({ data }), { status: 200 });
    });
  }

  return { seedIndex, seedSecondKb };
}
