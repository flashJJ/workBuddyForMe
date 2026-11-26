import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { createMockProvider } from '@wbfm/ai';
import { createWebCipher, type SecretCipher } from '../../secrets/cipher';
import { createMemoryService } from '../memory-service';
import { resolveEmbeddingTarget } from '../../ingestion/embedding-target';

vi.mock('../../ingestion/embedding-target', () => ({
  resolveEmbeddingTarget: vi.fn(),
}));

/**
 * v5.4：任务级评测剧本的召回前置。
 * 脚本依赖「评测 prompt 能选中对应规则」；mock 嵌入下用固定剧本锁定这一假设。
 */
const DEPLOY_RULE = '部署前必须先跑数据库迁移，再备份，确认迁移成功后才能上线。';
const DEPLOY_PROMPT =
  '[eval-task] 部署两步：先数据库迁移再备份，对吗？ require=数据库迁移|再备份 miss=直接上线，不用迁移';
const API_RULE = '修改接口前先跑全部单元测试，再更新接口文档，最后通知调用方。';
const API_PROMPT =
  '[eval-task] 修改接口前先跑全部单元测试再更新接口文档，对吗？ require=先跑全部单元测试|再更新接口文档 miss=直接改文档，跳过测试';

describe('v5.4 任务级评测召回前置', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;

  beforeEach(() => {
    db = createDatabase(':memory:');
    cipher = createWebCipher();
    vi.mocked(resolveEmbeddingTarget).mockReturnValue({
      provider: createMockProvider(),
      model: { modelId: 'mock-embed', capabilities: ['embedding'] },
    } as never);
  });

  it('两个剧本的 prompt 都能召回对应规则', async () => {
    const memory = createMemoryService({ db, cipher });
    const deploy = await memory.createManual({
      kind: 'rule',
      content: DEPLOY_RULE,
      importance: 0.9,
    });
    const apiChange = await memory.createManual({
      kind: 'rule',
      content: API_RULE,
      importance: 0.85,
    });

    const deployRecalled = await memory.recall({ query: DEPLOY_PROMPT });
    expect(deployRecalled.map((item) => item.id)).toContain(deploy.id);
    const apiRecalled = await memory.recall({ query: API_PROMPT });
    expect(apiRecalled.map((item) => item.id)).toContain(apiChange.id);
    db.close();
  });
});
