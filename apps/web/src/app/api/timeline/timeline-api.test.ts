import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { maybeSpillOutput, spillHash, SPILL_THRESHOLD_CHARS } from '@wbfm/core/tools';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as getEvents } from '../events/route';
import { GET as searchEvents } from '../search/route';
import { GET as exportSession } from '../export/session/route';
import { GET as getSpill } from '../spills/[hash]/route';
import { GET as getMessages } from '../conversations/[id]/messages/route';

describe('v2.9 事件 / 检索 / 导出 / 溢出 API', () => {
  let db: DatabaseInstance;
  let conversationId: string;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-web-timeline-')));
    db = createDatabase(':memory:');
    const services = __buildContainerForTest(db, createWebCipher());
    const assistantId = services.assistants.list()[0]!.id;
    conversationId = services.conversations.create(assistantId, '复盘会话').id;
    services.conversations.appendMessage({
      conversationId,
      role: 'user',
      content: '暗号是青鸟',
    });
    const assistant = services.conversations.appendMessage({
      conversationId,
      role: 'assistant',
      content: '',
      status: 'streaming',
    });
    services.conversations.completeMessage(assistant.id, '收到：青鸟已记下。', null, []);
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('GET /api/events 返回时间线与事件', async () => {
    const res = await getEvents(
      new Request(
        `http://127.0.0.1/x?scope=chat&scopeId=${conversationId}&limit=100`,
      ),
    );
    expect(res.status).toBe(200);
    const body = (await res.json()).data as {
      events: Array<{ type: string }>;
      items: Array<{ label: string; detail: string }>;
    };
    expect(body.events.map((event) => event.type)).toEqual([
      'message_started',
      'message_started',
      'message_completed',
    ]);
    expect(body.items.at(-1)!.detail).toContain('青鸟');
  });

  it('GET /api/search 支持中文 2 字词', async () => {
    const res = await searchEvents(new Request('http://127.0.0.1/x?q=青鸟'));
    expect(res.status).toBe(200);
    const list = (await res.json()).data as Array<{ scope: string; scopeId: string }>;
    expect(list.length).toBeGreaterThan(0);
    expect(list[0]!.scope).toBe('chat');
    expect(list[0]!.scopeId).toBe(conversationId);
  });

  it('GET /api/export/session 返回 ZIP', async () => {
    const res = await exportSession(
      new Request(
        `http://127.0.0.1/x?scope=chat&scopeId=${conversationId}`,
      ),
    );
    expect(res.status).toBe(200);
    expect(res.headers.get('content-type')).toBe('application/zip');
    expect(res.headers.get('content-disposition')).toContain('.zip');
    const bytes = await res.arrayBuffer();
    expect(bytes.byteLength).toBeGreaterThan(0);
  });

  it('v7.70：消息 limit 非法/非整数/越界返回 422；搜索非法时间返回 422；导出名过滤响应头字符', async () => {
    const params = { params: Promise.resolve({ id: conversationId }) };
    for (const limit of ['abc', '0', '-1', '1.5', '1001']) {
      const res = await getMessages(new Request(`http://127.0.0.1/x?limit=${limit}`), params);
      expect(res.status).toBe(422);
    }
    const ok = await getMessages(new Request('http://127.0.0.1/x?limit=1'), params);
    expect(ok.status).toBe(200);
    expect(((await ok.json()).data as unknown[]).length).toBe(1);

    const badFrom = await searchEvents(new Request('http://127.0.0.1/x?q=青鸟&from=not-a-date'));
    expect(badFrom.status).toBe(422);

    const badName = await exportSession(
      new Request('http://127.0.0.1/x?scope=chat&scopeId=bad%22%0D%0AValue'),
    );
    expect(badName.status).toBe(200);
    const disposition = badName.headers.get('content-disposition') ?? '';
    expect(disposition).not.toMatch(/[\r\n]/);
    expect(disposition).toContain('filename="wbfm-chat-bad___Value.zip"');
  });

  it('GET /api/spills/:hash 读取全文；非法 hash 404', async () => {
    const output = '丙'.repeat(SPILL_THRESHOLD_CHARS + 1);
    expect(maybeSpillOutput(output).ref).not.toBeNull();
    const hash = spillHash(output);
    const res = await getSpill(new Request('http://127.0.0.1/x'), {
      params: Promise.resolve({ hash }),
    });
    expect(res.status).toBe(200);
    expect(await res.text()).toBe(output);

    const bad = await getSpill(new Request('http://127.0.0.1/x'), {
      params: Promise.resolve({ hash: 'nope' }),
    });
    expect(bad.status).toBe(404);
  });

  it('v7.41：GET /api/search 按项目筛选对话域事件并标注项目', async () => {
    const services = __buildContainerForTest(db, createWebCipher());
    const project = services.projects.create({ name: '检索项目' });
    services.conversations.update(conversationId, { projectId: project.id });

    const byProject = await searchEvents(
      new Request(`http://127.0.0.1/x?q=青鸟&projectId=${project.id}`),
    );
    const rows = (await byProject.json()).data as Array<{
      scopeId: string;
      projectId?: string | null;
      projectName?: string | null;
    }>;
    expect(rows.length).toBeGreaterThan(0);
    expect(
      rows.every(
        (row) =>
          row.scopeId === conversationId &&
          row.projectId === project.id &&
          row.projectName === '检索项目',
      ),
    ).toBe(true);

    const ungrouped = await searchEvents(
      new Request('http://127.0.0.1/x?q=青鸟&projectId=none'),
    );
    expect((await ungrouped.json()).data).toEqual([]);
    const missing = await searchEvents(
      new Request('http://127.0.0.1/x?q=青鸟&projectId=missing'),
    );
    expect((await missing.json()).data).toEqual([]);
    const nonChat = await searchEvents(
      new Request(`http://127.0.0.1/x?q=青鸟&projectId=${project.id}&scope=task`),
    );
    expect((await nonChat.json()).data).toEqual([]);
  });
});
