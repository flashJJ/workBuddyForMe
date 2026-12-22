import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as getOverview } from './route';
import { POST as resetSelf } from './reset/route';
import { GET as listStrategies } from './strategies/route';
import { PATCH as retireStrategy } from './strategies/[id]/route';
import { GET as listEvents } from './events/route';
import { GET as exportSelf } from './export/route';

const jsonRequest = (body: unknown, method = 'POST') =>
  new Request('http://127.0.0.1/x', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

describe('/api/self 策略/导出/重置', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-web-self-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  const overview = async () => {
    const response = await getOverview(new Request('http://x'));
    expect(response.status).toBe(200);
    return (await response.json()).data as {
      profile: { selfKey: string };
    };
  };

  it('策略：列表与手动退役；审计记录用户动作', async () => {
    const { profile } = await overview();
    const repo = createSelfRepository(db);
    const strategy = repo.strategies.upsert({
      selfKey: profile.selfKey,
      domain: 'timing',
      key: 'timing:quiet-when-working',
      statement: '他在专注时，我先安静待着。',
    });

    const listed = await listStrategies(new Request('http://x?status=active'));
    expect((await listed.json()).data.strategies).toHaveLength(1);

    const retired = await retireStrategy(
      jsonRequest({ status: 'retired' }, 'PATCH'),
      idParams(strategy.id),
    );
    expect((await retired.json()).data.strategy.status).toBe('retired');

    const events = await listEvents(new Request('http://x'));
    const eventData = (await events.json()).data.events as Array<{ actor: string; action: string }>;
    expect(eventData.some((event) => event.action === 'strategy.retire' && event.actor === 'user')).toBe(
      true,
    );
  });

  it('导出：JSON 附件与「她的一页」Markdown', async () => {
    await overview();
    const json = await exportSelf(new Request('http://x?format=json'));
    expect(json.headers.get('content-disposition')).toContain('attachment');
    const snapshot = await json.json();
    expect(snapshot.format).toBe('wbfm-self-export');
    expect(snapshot.version).toBe(1);
    expect(Array.isArray(snapshot.memories)).toBe(true);

    const md = await exportSelf(new Request('http://x?format=md'));
    const text = await md.text();
    expect(md.headers.get('content-type')).toContain('text/markdown');
    expect(text).toContain('# 她的一页');
  });

  it('重置：缺 confirm 422；确认后归档记忆并清空叙事', async () => {
    const { profile } = await overview();
    const repo = createSelfRepository(db);
    repo.memories.add({
      selfKey: profile.selfKey,
      kind: 'experience',
      content: '我陪他熬过一次夜。',
      status: 'active',
    });
    repo.profile.setNarrative(profile.selfKey, '旧叙事', 3);

    const bad = await resetSelf(jsonRequest({}));
    expect(bad.status).toBe(422);

    const done = await resetSelf(jsonRequest({ confirm: true }));
    const data = (await done.json()).data;
    expect(data.archivedMemories).toBe(1);
    expect(data.resetNarrative).toBe(true);
    const after = createSelfRepository(db).profile.find(profile.selfKey)!;
    expect(after.narrative).toBe('');
    expect(after.narrativeVersion).toBe(1);
  });
});
