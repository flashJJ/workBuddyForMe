import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { DELETE as resetBible, GET as getBible, PUT as putBible } from './bible/route';
import { DELETE as resetBook, GET as getBook, POST as postBook } from './book/route';
import { GET as getDecisions, POST as postDecision } from './decisions/route';

const jsonRequest = (body: unknown, method = 'POST', url = 'http://127.0.0.1/x') =>
  new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('/api/self/life 角色圣经与人生之书', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-web-self-life-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });
  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('角色圣经 GET 默认、PUT 局部保存、DELETE 恢复默认', async () => {
    const initial = await getBible(new Request('http://x/api/self/life/bible'));
    expect(initial.status).toBe(200);
    const first = (await initial.json()).data as { bible: { want: string; identity: { displayName: string } }; defaulted: boolean };
    expect(first.defaulted).toBe(true);
    expect(first.bible.want).toBeTruthy();

    const saved = await putBible(jsonRequest({ want: '学会做曲奇', traits: [{ name: '细心', intensity: 5 }] }, 'PUT'));
    expect(saved.status).toBe(200);
    const next = (await saved.json()).data as { bible: { want: string; traits: Array<{ name: string }> }; defaulted: boolean };
    expect(next.defaulted).toBe(false);
    expect(next.bible.want).toBe('学会做曲奇');
    expect(next.bible.traits).toEqual([{ name: '细心', intensity: 5 }]);

    const bad = await putBible(jsonRequest({ displayName: '' }, 'PUT'));
    expect(bad.status).toBe(422);

    const reset = await resetBible(new Request('http://x/api/self/life/bible', { method: 'DELETE' }));
    expect((await reset.json()).data.defaulted).toBe(true);
  });

  it('人生之书 GET、POST 章节/伏笔动作、非法动作 422、DELETE 重置', async () => {
    const initial = await getBook(new Request('http://x/api/self/life/book'));
    expect(initial.status).toBe(200);
    const book = (await initial.json()).data.book as { chapters: Array<{ id: string; status: string }> };
    expect(book.chapters[0]!.status).toBe('active');

    const opened = await postBook(jsonRequest({
      action: { type: 'open-chapter', title: '第二章 · 夜话', theme: '陪伴' },
    }));
    expect(opened.status).toBe(200);
    const nextBook = (await opened.json()).data.book as { chapters: Array<{ status: string }> };
    expect(nextBook.chapters.map((c) => c.status)).toEqual(['closed', 'active']);

    const added = await postBook(jsonRequest({ action: { type: 'add-thread', title: '学做甜点' } }));
    expect(added.status).toBe(200);
    const withThread = (await added.json()).data.book as { threads: Array<{ id: string; status: string }> };
    expect(withThread.threads[0]!.status).toBe('setup');

    const resolved = await postBook(jsonRequest({
      action: { type: 'resolve-thread', threadId: withThread.threads[0]!.id },
    }));
    expect(resolved.status).toBe(200);
    expect((await resolved.json()).data.book.threads[0]!.status).toBe('payoff');

    const bad = await postBook(jsonRequest({ action: { type: 'advance-thread', threadId: 'missing' } }));
    expect(bad.status).toBe(422);

    const reset = await resetBook(new Request('http://x/api/self/life/book', { method: 'DELETE' }));
    expect((await reset.json()).data.book.chapters).toHaveLength(1);
  });

  it('决策日志 GET/POST：记录结果与评分理由，非法动作/结果 422', async () => {
    const empty = await getDecisions(new Request('http://x/api/self/life/decisions'));
    expect(empty.status).toBe(200);
    expect((await empty.json()).data.log.entries).toEqual([]);

    const recorded = await postDecision(jsonRequest({
      actionId: 'memory-share', outcome: 'accepted', score: 0.52, reasons: ['base:weight', 'bible:affinity'],
    }));
    expect(recorded.status).toBe(200);
    const result = (await recorded.json()).data as {
      record: { actionId: string; outcome: string; score: number; reasons: string[] };
      log: { entries: unknown[] };
      book: { events: Array<{ kind: string }> };
      memoryRecorded: boolean;
    };
    expect(result.record).toMatchObject({ actionId: 'memory-share', outcome: 'accepted', score: 0.52 });
    expect(result.record.reasons).toEqual(['base:weight', 'bible:affinity']);
    expect(result.book.events.at(-1)!.kind).toBe('interaction:accepted');
    expect(result.memoryRecorded).toBe(false);

    const listed = await getDecisions(new Request('http://x/api/self/life/decisions?limit=1'));
    expect((await listed.json()).data.log.entries).toHaveLength(1);

    const badOutcome = await postDecision(jsonRequest({ actionId: 'memory-share', outcome: 'weird' }));
    expect(badOutcome.status).toBe(422);
    const badAction = await postDecision(jsonRequest({ actionId: 'dance', outcome: 'accepted' }));
    expect(badAction.status).toBe(422);
  });
});
