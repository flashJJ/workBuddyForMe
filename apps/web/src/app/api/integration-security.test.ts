import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createConversationRepository, createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as listConversations, POST as createConversation } from './conversations/route';

/**
 * ENG-04 集成层：真实路由（defineRoute）+ 请求边界（SEC-01）+ 托管令牌（token-guard）+ 容器 + 内存库。
 * 与 lib/server 的单测不同，这里走完整「请求 → 守卫 → 容器服务 → 仓储」链路，
 * 断言拒绝时 HTTP 状态与「数据库无写入」同时成立。
 */
const HOST = '127.0.0.1:42337';
const ORIGIN = `http://${HOST}`;

function request(
  path: string,
  init: { method?: string; headers?: Record<string, string>; body?: unknown } = {},
): Request {
  const { method = 'POST', headers = {}, body } = init;
  return new Request(`http://${HOST}${path}`, {
    method,
    headers: {
      'content-type': 'application/json',
      host: HOST,
      origin: ORIGIN,
      'sec-fetch-site': 'same-origin',
      ...headers,
    },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
}

describe('API 安全边界集成（SEC-01 请求边界 + 托管令牌 + 容器 + 内存库）', () => {
  let db: DatabaseInstance;
  let builtinAssistantId: string;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-web-sec-')));
    db = createDatabase(':memory:');
    const services = __buildContainerForTest(db, createWebCipher());
    builtinAssistantId = services.assistants.list()[0]!.id;
  });

  afterEach(() => {
    vi.unstubAllEnvs();
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  const countConversations = () => createConversationRepository(db).list().length;
  const createBody = () => ({ assistantId: builtinAssistantId, title: '边界验证' });

  it('同源本机请求通过全部守卫并真实落库', async () => {
    const response = await createConversation(request('/api/conversations', { body: createBody() }));
    expect(response.status).toBe(201);
    expect((await response.json()).data.title).toBe('边界验证');
    expect(countConversations()).toBe(1);
  });

  it('跨站 Origin（https://evil.example）被拒绝 403 FORBIDDEN，且不产生写入', async () => {
    const response = await createConversation(
      request('/api/conversations', {
        headers: { origin: 'https://evil.example' },
        body: createBody(),
      }),
    );
    expect(response.status).toBe(403);
    expect((await response.json()).error.code).toBe('FORBIDDEN');
    expect(countConversations()).toBe(0);
  });

  it('非本机 Host / DNS rebinding 域名被拒绝 403，且不产生写入', async () => {
    for (const host of ['evil.example', '192.168.1.50:42337']) {
      const response = await createConversation(
        request('/api/conversations', {
          headers: { host, origin: `http://${host}` },
          body: createBody(),
        }),
      );
      expect(response.status, `host=${host}`).toBe(403);
    }
    expect(countConversations()).toBe(0);
  });

  it('Sec-Fetch-Site: cross-site 被拒绝 403，且不产生写入', async () => {
    const response = await createConversation(
      request('/api/conversations', {
        headers: { 'sec-fetch-site': 'cross-site' },
        body: createBody(),
      }),
    );
    expect(response.status).toBe(403);
    expect(countConversations()).toBe(0);
  });

  it('本机但不同源的 Origin 与非法 Origin 均被拒绝 403', async () => {
    for (const origin of ['http://localhost:42337', 'http://127.0.0.1:42338', 'not a url']) {
      const response = await createConversation(
        request('/api/conversations', { headers: { origin }, body: createBody() }),
      );
      expect(response.status, `origin=${origin}`).toBe(403);
    }
    expect(countConversations()).toBe(0);
  });

  describe('托管模式令牌（WBFM_SERVER_MANAGED=1）', () => {
    beforeEach(() => {
      vi.stubEnv('WBFM_SERVER_MANAGED', '1');
      vi.stubEnv('WBFM_TOKEN', 'managed-secret');
    });

    it('缺少或错误令牌返回 401 UNAUTHORIZED，且不落库', async () => {
      const missing = await createConversation(
        request('/api/conversations', { body: createBody() }),
      );
      expect(missing.status).toBe(401);
      expect((await missing.json()).error.code).toBe('UNAUTHORIZED');

      const wrong = await createConversation(
        request('/api/conversations', {
          headers: { 'x-wbfm-token': 'wrong' },
          body: createBody(),
        }),
      );
      expect(wrong.status).toBe(401);
      expect(countConversations()).toBe(0);
    });

    it('正确 header 令牌放行；跨源请求即使带有效令牌仍被 403 拒绝', async () => {
      const ok = await createConversation(
        request('/api/conversations', {
          headers: { 'x-wbfm-token': 'managed-secret' },
          body: createBody(),
        }),
      );
      expect(ok.status).toBe(201);

      const cross = await createConversation(
        request('/api/conversations', {
          headers: { 'x-wbfm-token': 'managed-secret', origin: 'https://evil.example' },
          body: createBody(),
        }),
      );
      expect(cross.status).toBe(403);
      expect(countConversations()).toBe(1);
    });

    it('GET 允许 query 令牌；写方法 POST 不接受 query 令牌（仅 header）', async () => {
      const getOk = await listConversations(
        request('/api/conversations?token=managed-secret', { method: 'GET' }),
      );
      expect(getOk.status).toBe(200);

      const getMissing = await listConversations(
        request('/api/conversations', { method: 'GET' }),
      );
      expect(getMissing.status).toBe(401);

      const postWithQuery = await createConversation(
        request('/api/conversations?token=managed-secret', { body: createBody() }),
      );
      expect(postWithQuery.status).toBe(401);
      expect(countConversations()).toBe(0);
    });
  });
});
