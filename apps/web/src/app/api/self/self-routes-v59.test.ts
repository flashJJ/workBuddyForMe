import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as getOverview } from './route';
import { POST as importSelf } from './import/route';
import { GET as listMemories } from './memories/route';
import { PATCH as patchStrategy } from './strategies/[id]/route';

const jsonRequest = (body: unknown, method = 'POST') =>
  new Request('http://127.0.0.1/x', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const rawRequest = (text: string, method = 'POST') =>
  new Request('http://127.0.0.1/x', {
    method,
    headers: { 'content-type': 'application/json' },
    body: text,
  });

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

function exportPayload() {
  return {
    format: 'wbfm-self-export',
    version: 1,
    self: {
      selfKey: 'vrm:builtin:old',
      displayName: '旧她',
      profile: {
        displayName: '旧她',
        origin: '我是从设定卡里醒来的。',
        narrative: '我记得一起改 bug 的晚上。',
        narrativeVersion: 2,
        traits: ['慢热'],
        likes: [],
        dislikes: [],
        boundaries: [],
      },
    },
    memories: [
      {
        kind: 'experience',
        content: '我陪他把报错追到深夜。',
        status: 'active',
        source: 'extract',
        subjectKey: 'experience:debug',
      },
    ],
    desires: [{ kind: 'want', content: '我想学着自己找缓存问题。', intensity: 0.7 }],
    strategies: [{ domain: 'timing', key: 'timing:quiet', statement: '他忙时我先安静。' }],
  };
}

describe('/api/self v5.9（导入、策略编辑、记忆分页）', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-web-self59-'));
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
      counts: Record<string, number>;
    };
  }

  it('导入：格式/版本/超大文件 422，成功写入并可重复导入', async () => {
    await overview();

    const badFormat = await importSelf(jsonRequest({ format: 'other', version: 1 }));
    expect(badFormat.status).toBe(422);
    expect((await badFormat.json()).error.details).toEqual({ reason: 'format' });

    const badVersion = await importSelf(jsonRequest({ format: 'wbfm-self-export', version: 2 }));
    expect(badVersion.status).toBe(422);
    expect((await badVersion.json()).error.details).toEqual({ reason: 'version' });

    const oversizedBody = JSON.stringify({
      format: 'wbfm-self-export',
      version: 1,
      self: { selfKey: 'x' },
      pad: 'x'.repeat(2 * 1024 * 1024),
    });
    const oversized = await importSelf(rawRequest(oversizedBody));
    expect(oversized.status).toBe(422);
    expect((await oversized.json()).error.details).toEqual({ reason: 'too_large' });

    const first = await importSelf(jsonRequest(exportPayload()));
    expect(first.status).toBe(200);
    const firstResult = (await first.json()).data.result;
    expect(firstResult).toMatchObject({
      sourceSelfKey: 'vrm:builtin:old',
      imported: { memories: 1, desires: 1, strategies: 1 },
      profileUpdated: true,
    });

    const second = await importSelf(jsonRequest(exportPayload()));
    const secondResult = (await second.json()).data.result;
    expect(secondResult.imported).toEqual({ memories: 0, desires: 0, strategies: 0, dates: 0 });
    expect(secondResult.skipped).toEqual({ memories: 1, desires: 1, strategies: 1, dates: 0 });
  });

  it('策略编辑：改文案自动锁定，解锁与退役可逆，空 body 422', async () => {
    const data = await overview();
    const repo = createSelfRepository(db);
    const strategy = repo.strategies.upsert({
      selfKey: data.profile.selfKey,
      domain: 'timing',
      key: 'timing:quiet',
      statement: '他忙时我先安静。',
    });

    const edited = await patchStrategy(
      jsonRequest({ statement: '他专注时，我就在旁边待着。' }, 'PATCH'),
      idParams(strategy.id),
    );
    expect(edited.status).toBe(200);
    const editedStrategy = (await edited.json()).data.strategy;
    expect(editedStrategy.statement).toBe('他专注时，我就在旁边待着。');
    expect(editedStrategy.locked).toBe(true);
    expect(editedStrategy.editedAt).toBeTruthy();

    const unlocked = await patchStrategy(jsonRequest({ locked: false }, 'PATCH'), idParams(strategy.id));
    expect((await unlocked.json()).data.strategy.locked).toBe(false);

    const retired = await patchStrategy(jsonRequest({ status: 'retired' }, 'PATCH'), idParams(strategy.id));
    expect((await retired.json()).data.strategy.status).toBe('retired');

    const empty = await patchStrategy(jsonRequest({}, 'PATCH'), idParams(strategy.id));
    expect(empty.status).toBe(422);
  });

  it('记忆分页：搜索、排序与 offset', async () => {
    const data = await overview();
    const repo = createSelfRepository(db);
    repo.memories.add({
      selfKey: data.profile.selfKey,
      kind: 'experience',
      content: '我陪他改 bug 到深夜。',
      importance: 0.4,
    });
    repo.memories.add({
      selfKey: data.profile.selfKey,
      kind: 'feeling',
      content: '他夸我提醒得及时。',
      importance: 0.9,
    });
    repo.memories.add({
      selfKey: data.profile.selfKey,
      kind: 'preference',
      content: '我喜欢安静的音乐。',
      importance: 0.6,
    });

    const searched = await listMemories(new Request('http://x?search=bug'));
    const searchedData = (await searched.json()).data;
    expect(searchedData.total).toBe(1);
    expect(searchedData.memories[0].content).toContain('bug');

    const sorted = await listMemories(new Request('http://x?sort=importance&limit=2'));
    const sortedData = (await sorted.json()).data;
    expect(sortedData.memories[0].content).toContain('夸我');
    expect(sortedData.nextOffset).toBe(2);

    const secondPage = await listMemories(
      new Request('http://x?sort=importance&limit=2&offset=2'),
    );
    const secondData = (await secondPage.json()).data;
    expect(secondData.memories).toHaveLength(1);
    expect(secondData.nextOffset).toBeNull();
  });
});
