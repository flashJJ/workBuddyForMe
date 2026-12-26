import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { ApiError } from '@wbfm/shared/errors';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { POST } from './route';

describe('v7.47 批量项目建议 API', () => {
  let db: DatabaseInstance;
  let container: ReturnType<typeof __buildContainerForTest>;
  let suggestBatch: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-web-v747-')));
    db = createDatabase(':memory:');
    container = __buildContainerForTest(db, createWebCipher());
    suggestBatch = vi.fn();
    container.projectSuggestions = {
      suggestForConversation: vi.fn(),
      suggestForUngroupedConversations: suggestBatch,
    } as never;
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('POST 返回统一包装的只读建议清单并传入 signal', async () => {
    const result = {
      items: [
        {
          conversationId: 'c1',
          title: '论文会话',
          suggestion: {
            decision: 'existing',
            projectId: 'p1',
            projectName: '论文项目',
            confidence: 0.8,
            reason: '主题一致',
          },
        },
      ],
    };
    suggestBatch.mockResolvedValueOnce(result);
    const response = await POST(
      new Request('http://127.0.0.1/x', { method: 'POST' }),
    );
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual(result);
    expect(suggestBatch).toHaveBeenCalledWith(
      expect.objectContaining({ signal: expect.any(AbortSignal) }),
    );
  });

  it('映射服务 503 错误', async () => {
    suggestBatch.mockRejectedValueOnce(
      new ApiError('SERVICE_UNAVAILABLE', 'AI 归类建议暂不可用', {
        code: 'PROJECT_SUGGESTION_UNAVAILABLE',
      }),
    );
    const response = await POST(
      new Request('http://127.0.0.1/x', { method: 'POST' }),
    );
    expect(response.status).toBe(503);
  });
});
