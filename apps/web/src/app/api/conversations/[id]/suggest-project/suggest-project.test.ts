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

const params = (id: string) => ({ params: Promise.resolve({ id }) });

describe('v7.43 项目归类建议 API', () => {
  let db: DatabaseInstance;
  let container: ReturnType<typeof __buildContainerForTest>;
  let suggest: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-web-v743-')));
    db = createDatabase(':memory:');
    container = __buildContainerForTest(db, createWebCipher());
    suggest = vi.fn();
    container.projectSuggestions = { suggestForConversation: suggest } as never;
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('POST 返回统一包装的只读建议并传入会话 id', async () => {
    suggest.mockResolvedValueOnce({
      decision: 'existing',
      projectId: 'p1',
      projectName: '论文项目',
      confidence: 0.8,
      reason: '主题一致',
    });
    const response = await POST(new Request('http://127.0.0.1/x', { method: 'POST' }), params('c1'));
    expect(response.status).toBe(200);
    expect((await response.json()).data).toEqual({
      suggestion: {
        decision: 'existing',
        projectId: 'p1',
        projectName: '论文项目',
        confidence: 0.8,
        reason: '主题一致',
      },
    });
    expect(suggest).toHaveBeenCalledWith('c1', expect.objectContaining({ signal: expect.any(AbortSignal) }));
  });

  it('映射服务错误：404 / 422 / 503', async () => {
    suggest.mockRejectedValueOnce(ApiError.notFound('会话', 'ghost'));
    const notFound = await POST(new Request('http://127.0.0.1/x', { method: 'POST' }), params('ghost'));
    expect(notFound.status).toBe(404);

    suggest.mockRejectedValueOnce(
      ApiError.validation('仅未归档的未分组工作会话可获取 AI 归类建议', {
        code: 'PROJECT_SUGGESTION_NOT_ELIGIBLE',
      }),
    );
    const notEligible = await POST(
      new Request('http://127.0.0.1/x', { method: 'POST' }),
      params('c1'),
    );
    expect(notEligible.status).toBe(422);

    suggest.mockRejectedValueOnce(
      new ApiError('SERVICE_UNAVAILABLE', 'AI 归类建议暂不可用', {
        code: 'PROJECT_SUGGESTION_UNAVAILABLE',
      }),
    );
    const unavailable = await POST(
      new Request('http://127.0.0.1/x', { method: 'POST' }),
      params('c1'),
    );
    expect(unavailable.status).toBe(503);
  });
});
