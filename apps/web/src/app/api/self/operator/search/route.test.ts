import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { createSettingsService } from '@wbfm/core/services';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { POST as searchOperator } from './route';

const jsonRequest = (body: unknown) =>
  new Request('http://x/api/self/operator/search', {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('/api/self/operator/search（v5.18）', () => {
  let db: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-operator-search-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  function seedConversation(title: string, contents: string[]): string {
    const assistantId = createAssistantRepository(db).list()[0]!.id;
    const conversation = createConversationRepository(db).create({ assistantId, title });
    const now = Date.now();
    contents.forEach((content, index) => {
      db.prepare(
        `INSERT INTO messages(id, conversation_id, role, content, created_at)
         VALUES(?, ?, ?, ?, ?)`,
      ).run(
        `m-${conversation.id}-${index}`,
        conversation.id,
        index % 2 === 0 ? 'user' : 'assistant',
        content,
        new Date(now - (index + 1) * 60_000).toISOString(),
      );
    });
    return conversation.id;
  }

  it('返回跨会话片段：来源、标题与命中原文', async () => {
    const conversationId = seedConversation('登录问题', [
      '上次那个登录报错是怎么修的？',
      '是因为 token 过期，重新登录就好了。',
    ]);
    seedConversation('闲聊', ['今天天气不错，出去走走。']);

    const response = await searchOperator(jsonRequest({ query: '登录报错怎么修' }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: {
        snippets: Array<{
          assistantName: string;
          conversationId: string;
          messageId: string;
          title: string;
          at: string;
          content: string;
        }>;
        disabled: boolean;
      };
    };

    expect(body.data.disabled).toBe(false);
    expect(body.data.snippets).toHaveLength(1);
    expect(body.data.snippets[0]).toMatchObject({
      title: '登录问题',
      conversationId,
      messageId: `m-${conversationId}-0`,
    });
    expect(body.data.snippets[0]!.content).toContain('登录报错');
    expect(body.data.snippets[0]!.assistantName).toBeTruthy();
  });

  it('无命中返回空数组', async () => {
    seedConversation('闲聊', ['今天天气不错，出去走走。']);

    const response = await searchOperator(jsonRequest({ query: '量子纠缠' }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as { data: { snippets: unknown[] } };
    expect(body.data.snippets).toEqual([]);
  });

  it('自我记忆关闭时返回 disabled，与「没翻到」区分', async () => {
    createSettingsService({ db, cipher: createWebCipher() }).update({ selfMemoryEnabled: false });

    const response = await searchOperator(jsonRequest({ query: '登录报错' }));
    expect(response.status).toBe(200);
    const body = (await response.json()) as {
      data: { snippets: unknown[]; disabled: boolean };
    };
    expect(body.data).toEqual({ snippets: [], disabled: true });
  });

  it('空查询被拒绝：422 参数校验失败', async () => {
    const response = await searchOperator(jsonRequest({ query: '   ' }));
    expect(response.status).toBe(422);
    const body = (await response.json()) as { error: { code: string } };
    expect(body.error.code).toBe('VALIDATION_ERROR');
  });
});
