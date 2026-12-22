import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createMemoryRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as listMemories, POST as createMemory } from '../route';
import { PATCH } from '../[id]/route';
import { POST as clearAll } from '../clear/route';
import { GET as listChanges } from '../changes/route';
import { POST as requestT2 } from '../workspace/reviews/route';
import { POST as resolveReview } from '../workspace/reviews/[id]/route';

const jsonRequest = (body: unknown, method = 'POST') =>
  new Request('http://127.0.0.1/x', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const idParams = (id: string) => ({ params: Promise.resolve({ id }) });

describe('记忆库管理路由（M4）', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-web-m4-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('v5.5：T2 约束与固定项只建复核，确认后才应用', async () => {
    const postT2 = (body: unknown) =>
      requestT2(
        new Request('http://x?assistantId=a1', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );
    const created = await postT2({
      kind: 'constraint',
      content: '用户对花生过敏',
      subjectKey: 'allergy:peanut',
    });
    expect(created.status).toBe(201);
    const review = (await created.json()).data as { id: string; action: string; status: string };
    expect(review).toMatchObject({ action: 'constraint', status: 'pending' });
    expect(
      ((await (await listMemories(new Request('http://x?kind=constraint'))).json()).data as unknown[])
        .length,
    ).toBe(0);

    const resolve = (id: string) =>
      resolveReview(
        new Request('http://x?assistantId=a1', {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ status: 'approved' }),
        }),
        idParams(id),
      );
    const approved = await resolve(review.id);
    expect(approved.status).toBe(200);
    const constraints = (await (
      await listMemories(new Request('http://x?kind=constraint'))
    ).json()).data as Array<{ pinned: boolean; subjectKey: string | null }>;
    expect(constraints).toHaveLength(1);
    expect(constraints[0]).toMatchObject({ pinned: true, subjectKey: 'allergy:peanut' });

    const repo = createMemoryRepository(db);
    const target = repo.add({
      kind: 'fact',
      content: '偏好中文回复',
      importance: 0.6,
      scope: 'assistant',
      assistantId: 'a1',
    });
    const pinnedReview = await postT2({
      kind: 'pinned',
      memoryId: target.id,
      pinned: true,
    });
    expect(pinnedReview.status).toBe(201);
    const pinnedData = (await pinnedReview.json()).data as { id: string };
    await resolve(pinnedData.id);
    expect(repo.findById(target.id)?.pinned).toBe(true);

    const globalTarget = repo.add({ kind: 'fact', content: '全局记忆', importance: 0.5 });
    const rejected = await postT2({ kind: 'pinned', memoryId: globalTarget.id, pinned: true });
    expect(rejected.status).toBe(422);
  });

  it('v5.5：变更追溯聚合 memory 与 workspace，支持过滤与校验', async () => {
    await createMemory(jsonRequest({ kind: 'fact', content: '记忆变更来源' }));
    db.prepare(
      `INSERT INTO memory_workspace_events
         (assistant_id, path, action, actor, created_at)
       VALUES (?, ?, ?, ?, ?)`,
    ).run(
      'a1',
      '/memory/topics/v55-changes-probe.md',
      'workspace_update',
      'agent',
      '2099-01-01T00:00:00.000Z',
    );

    const all = await listChanges(new Request('http://x?assistantId=a1'));
    expect(all.status).toBe(200);
    const entries = (await all.json()).data as Array<{
      source: string;
      path?: string;
      summary: string;
    }>;
    // 容器可能有种子事件，只校验本次写入的两条相对顺序
    const ours = entries.filter(
      (entry) =>
        entry.summary === '记忆变更来源' ||
        entry.path === '/memory/topics/v55-changes-probe.md',
    );
    expect(ours.map((entry) => entry.source)).toEqual(['workspace', 'memory']);

    const memoryOnly = await listChanges(new Request('http://x?assistantId=a1&source=memory'));
    const memoryEntries = (await memoryOnly.json()).data as Array<{ source: string; summary: string }>;
    expect(memoryEntries.every((entry) => entry.source === 'memory')).toBe(true);
    expect(memoryEntries.some((entry) => entry.summary === '记忆变更来源')).toBe(true);

    const badLimit = await listChanges(new Request('http://x?assistantId=a1&limit=0'));
    expect(badLimit.status).toBe(422);
    const missingAssistant = await listChanges(new Request('http://x'));
    expect(missingAssistant.status).toBe(422);
  });

  it('v4.12：按状态清空只删除 archived', async () => {
    await createMemory(jsonRequest({ kind: 'fact', content: '保留' }));
    const archived = await createMemory(jsonRequest({ kind: 'event', content: '归档' }));
    const archivedId = (await archived.json()).data.id;
    await PATCH(jsonRequest({ status: 'archived' }, 'PATCH'), idParams(archivedId));

    const result = await clearAll(jsonRequest({ status: 'archived' }));
    expect(result.status).toBe(200);
    expect((await result.json()).data).toEqual({ removed: 1 });

    const rest = (await (await listMemories(new Request('http://x'))).json()).data as Array<{
      content: string;
    }>;
    expect(rest).toHaveLength(1);
    expect(rest[0]!.content).toBe('保留');
  });

});
