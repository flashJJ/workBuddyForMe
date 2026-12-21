import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createSelfRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as getOverview } from './route';
import { GET as listDates, POST as createDate } from './dates/route';
import { DELETE as deleteDate, PATCH as patchDate } from './dates/[id]/route';
import { GET as getTimeline } from './timeline/route';
import { POST as importSelf } from './import/route';

const jsonRequest = (body: unknown, method = 'POST') =>
  new Request('http://127.0.0.1/x', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

/** 用「今天」构造纪念日，避免固定 12/1 在跨天后失效（v6.2 修复日期定时炸弹） */
function todayMonthDay(): { month: number; day: number; year: number } {
  const now = new Date();
  return { month: now.getMonth() + 1, day: now.getDate(), year: now.getFullYear() };
}

describe('/api/self v5.10（纪念日、时间线、回顾）', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-web-self510-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  async function overview() {
    const response = await getOverview(new Request('http://x'));
    return (await response.json()).data as {
      profile: { selfKey: string };
      temporal: {
        daysTogether: number;
        nextDate: { title: string } | null;
        weekly: Record<string, number>;
      };
    };
  }

  it('纪念日 CRUD：201、列表、更新、删除与 404', async () => {
    await overview();
    const today = todayMonthDay();
    const created = await createDate(
      jsonRequest({
        kind: 'birthday',
        title: '她的生日',
        month: today.month,
        day: today.day,
        year: today.year - 2,
      }),
    );
    expect(created.status).toBe(201);
    const body = (await created.json()).data as { date: { id: string; ordinal: number } };
    expect(body.date.ordinal).toBe(3);

    const list = await listDates(new Request('http://x'));
    expect(((await list.json()).data as { dates: unknown[] }).dates).toHaveLength(1);

    const patched = await patchDate(
      jsonRequest({ leadDays: 0, month: 12, day: 2 }, 'PATCH'),
      idParams(body.date.id),
    );
    expect(patched.status).toBe(200);
    const patchedBody = (await patched.json()).data as { date: { day: number; leadDays: number } };
    expect(patchedBody.date.day).toBe(2);
    expect(patchedBody.date.leadDays).toBe(0);

    expect((await deleteDate(new Request('http://x', { method: 'DELETE' }), idParams(body.date.id)))
      .status).toBe(200);
    expect((await deleteDate(new Request('http://x', { method: 'DELETE' }), idParams(body.date.id)))
      .status).toBe(404);
  });

  it('非法日期与上限：422', async () => {
    await overview();
    const invalid = await createDate(jsonRequest({ title: '不存在', month: 2, day: 30 }));
    expect(invalid.status).toBe(422);

    for (let i = 0; i < 100; i += 1) {
      const response = await createDate(
        jsonRequest({ title: `日子 ${i}`, month: 1, day: 1 }),
      );
      expect(response.status).toBe(201);
    }
    const over = await createDate(jsonRequest({ title: '第一百零一条', month: 1, day: 1 }));
    expect(over.status).toBe(422);
  });

  it('时间线：倒序分页与 nextOffset', async () => {
    const selfKey = (await overview()).profile.selfKey;
    const repo = createSelfRepository(db);
    repo.dates.add({ selfKey, kind: 'custom', title: '一', month: 1, day: 1 });
    repo.dates.add({ selfKey, kind: 'custom', title: '二', month: 2, day: 2 });

    const first = await getTimeline(new Request('http://x?limit=1&offset=0'));
    const firstBody = (await first.json()).data as {
      entries: Array<{ kind: string }>;
      total: number;
      nextOffset: number | null;
    };
    expect(firstBody.total).toBeGreaterThanOrEqual(3);
    expect(firstBody.entries).toHaveLength(1);
    expect(firstBody.nextOffset).toBe(1);

    const second = await getTimeline(new Request('http://x?limit=1&offset=1'));
    const secondBody = (await second.json()).data as { entries: Array<{ kind: string }> };
    expect(secondBody.entries).toHaveLength(1);
  });

  it('概览 temporal：下一个日子与本周统计', async () => {
    await overview();
    const today = todayMonthDay();
    const created = await createDate(
      jsonRequest({ title: '快到了', month: today.month, day: today.day }),
    );
    expect(created.status).toBe(201);
    const data = await overview();
    expect(data.temporal.daysTogether).toBeGreaterThanOrEqual(1);
    expect(data.temporal.nextDate?.title).toBe('快到了');
    expect(data.temporal.weekly).toMatchObject({ memories: 0, milestones: 0 });
  });

  it('导入含 dates：首次写入，重复导入全部跳过', async () => {
    await overview();
    const payload = {
      format: 'wbfm-self-export',
      version: 1,
      self: { selfKey: 'vrm:builtin:old', displayName: '旧她' },
      memories: [],
      desires: [],
      strategies: [],
      dates: [
        { kind: 'birthday', title: '她的生日', month: 12, day: 1 },
        { kind: 'custom', title: '无效', month: 2, day: 30 },
      ],
    };
    const first = await importSelf(jsonRequest(payload));
    const firstResult = (await first.json()).data as {
      result: { imported: { dates: number }; skipped: { dates: number } };
    };
    expect(firstResult.result.imported.dates).toBe(1);
    expect(firstResult.result.skipped.dates).toBe(0);

    const second = await importSelf(jsonRequest(payload));
    const secondResult = (await second.json()).data as {
      result: { imported: { dates: number }; skipped: { dates: number } };
    };
    expect(secondResult.result.imported.dates).toBe(0);
    expect(secondResult.result.skipped.dates).toBe(1);
  });
});
