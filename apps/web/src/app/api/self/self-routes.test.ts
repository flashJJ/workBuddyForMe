import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createSelfRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as getOverview, PATCH as patchProfile } from './route';
import { POST as resetSelf } from './reset/route';
import { POST as awaken } from './awaken/route';
import { GET as listMemories } from './memories/route';
import { PATCH as patchMemory, DELETE as deleteMemory } from './memories/[id]/route';
import { GET as listDesires, POST as addDesire } from './desires/route';
import { PATCH as patchDesire } from './desires/[id]/route';
import { GET as listReflections } from './reflections/route';
import { POST as applyReflection } from './reflections/[id]/apply/route';
import { POST as rejectReflection } from './reflections/[id]/reject/route';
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

describe('/api/self 全链路（M7）', () => {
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
      profile: { id: string; selfKey: string; displayName: string; narrative: string; narrativeVersion: number; originStoryAt: string | null };
      counts: Record<string, number>;
      settings: Record<string, unknown>;
    };
  };

  it('概览：首次进入建档并返回统计与开关', async () => {
    const data = await overview();
    expect(data.profile.selfKey.length).toBeGreaterThan(0);
    expect(data.profile.displayName).toBe('她');
    expect(data.counts).toEqual({ memories: 0, candidates: 0, desires: 0, strategies: 0 });
    expect(data.settings.selfMemoryEnabled).toBe(true);
    expect(data.settings.selfInitiativeEnabled).toBe(false);
  });

  it('档案编辑：更新名字与边界；空名字 422', async () => {
    const { profile } = await overview();
    const patched = await patchProfile(
      jsonRequest({ displayName: '雪团', boundaries: ['不半夜吵人'] }, 'PATCH'),
    );
    expect(patched.status).toBe(200);
    const updated = (await patched.json()).data.profile;
    expect(updated.displayName).toBe('雪团');
    expect(updated.boundaries).toEqual(['不半夜吵人']);

    const bad = await patchProfile(jsonRequest({ displayName: '' }, 'PATCH'));
    expect(bad.status).toBe(422);
    expect((await bad.json()).error.code).toBe('VALIDATION_ERROR');
    expect(profile.id).toBeTruthy();
  });

  it('首次自述：模板兜底并落库一次，重复调用不再生成', async () => {
    const first = await awaken(new Request('http://x', { method: 'POST' }));
    expect(first.status).toBe(200);
    const firstData = (await first.json()).data;
    expect(firstData.created).toBe(true);
    expect(firstData.say).toContain('我是');
    expect(firstData.profile.originStoryAt).toBeTruthy();

    const second = await awaken(new Request('http://x', { method: 'POST' }));
    const secondData = (await second.json()).data;
    expect(secondData.created).toBe(false);
    expect(secondData.say).toBeNull();
  });

  it('记忆：候选筛选、确认、提升、归档与硬删除', async () => {
    const { profile } = await overview();
    const repo = createSelfRepository(db);
    const candidate = repo.memories.add({
      selfKey: profile.selfKey,
      kind: 'promise',
      content: '我答应过要少在他忙的时候插话。',
      status: 'candidate',
      reviewRequired: true,
    });
    repo.memories.add({
      selfKey: profile.selfKey,
      kind: 'experience',
      content: '我陪他把报错追到深夜。',
      status: 'active',
    });

    const candidates = await listMemories(new Request('http://x?status=candidate'));
    const candidateData = (await candidates.json()).data;
    expect(candidateData.total).toBe(1);
    expect(candidateData.memories[0].id).toBe(candidate.id);

    const confirmed = await patchMemory(jsonRequest({ action: 'confirm' }, 'PATCH'), idParams(candidate.id));
    expect(confirmed.status).toBe(200);
    expect((await confirmed.json()).data.memory).toMatchObject({
      status: 'active',
      reviewRequired: false,
    });

    const promoted = await patchMemory(jsonRequest({ action: 'promote' }, 'PATCH'), idParams(candidate.id));
    expect((await promoted.json()).data.memory.importance).toBeGreaterThanOrEqual(0.8);

    const archived = await patchMemory(jsonRequest({ action: 'archive' }, 'PATCH'), idParams(candidate.id));
    expect((await archived.json()).data.memory.status).toBe('archived');

    const removed = await deleteMemory(
      new Request('http://x', { method: 'DELETE' }),
      idParams(candidate.id),
    );
    expect((await removed.json()).data.deleted).toBe(true);
    expect(repo.memories.findById(candidate.id)).toBeNull();

    const missing = await patchMemory(jsonRequest({ action: 'confirm' }, 'PATCH'), idParams('9999'));
    expect(missing.status).toBe(404);
  });

  it('心愿：新增 201、列表、状态流转与 404', async () => {
    const created = await addDesire(
      jsonRequest({ kind: 'curiosity', content: '我想知道他后来有没有睡够。' }),
    );
    expect(created.status).toBe(201);
    const desire = (await created.json()).data.desire;
    expect(desire.status).toBe('open');
    expect(desire.source).toBe('manual');

    const listed = await listDesires(new Request('http://x?status=open'));
    expect((await listed.json()).data.desires).toHaveLength(1);

    const satisfied = await patchDesire(
      jsonRequest({ status: 'satisfied', intensity: 0.9 }, 'PATCH'),
      idParams(desire.id),
    );
    const updated = (await satisfied.json()).data.desire;
    expect(updated.status).toBe('satisfied');
    expect(updated.intensity).toBe(0.9);

    const missing = await patchDesire(jsonRequest({ status: 'dropped' }, 'PATCH'), idParams('9999'));
    expect(missing.status).toBe(404);
  });

  it('反思：待确认版本可应用/拒绝，已拒绝不可再应用', async () => {
    const { profile } = await overview();
    const repo = createSelfRepository(db);
    const pending = repo.reflections.add({
      selfKey: profile.selfKey,
      kind: 'daily',
      summary: '这两天我陪他改 bug，发现自己喜欢一起拆问题的感觉。',
      narrativeBefore: profile.narrative,
      narrativeAfter: '我是她。我记得那些一起熬夜的晚上。',
      narrativeVersion: 2,
      status: 'pending',
    });
    const rejectedRow = repo.reflections.add({
      selfKey: profile.selfKey,
      kind: 'daily',
      summary: '这次不算。',
      narrativeBefore: profile.narrative,
      narrativeAfter: '另一个版本。',
      narrativeVersion: 2,
      status: 'pending',
    });

    const listed = await listReflections(new Request('http://x'));
    expect((await listed.json()).data.reflections).toHaveLength(2);

    const applied = await applyReflection(
      new Request('http://x', { method: 'POST' }),
      idParams(pending.id),
    );
    const appliedData = (await applied.json()).data;
    expect(appliedData.reflection.status).toBe('applied');
    expect(appliedData.profile.narrative).toBe('我是她。我记得那些一起熬夜的晚上。');
    expect(appliedData.profile.narrativeVersion).toBeGreaterThanOrEqual(2);

    const rejected = await rejectReflection(
      new Request('http://x', { method: 'POST' }),
      idParams(rejectedRow.id),
    );
    expect((await rejected.json()).data.rejected).toBe(true);

    const conflict = await applyReflection(
      new Request('http://x', { method: 'POST' }),
      idParams(rejectedRow.id),
    );
    expect(conflict.status).toBe(409);
  });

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
