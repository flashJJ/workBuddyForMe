import { mkdirSync, mkdtempSync, realpathSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createMessageRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { GET as listProjects, POST as createProject } from './route';
import { GET as getProject, PATCH as patchProject, DELETE as deleteProject } from './[id]/route';
import {
  GET as historyCandidates,
  POST as assignHistory,
} from './[id]/assign-conversations/route';
import { GET as getWorkingDirectoryStatus } from './[id]/working-directory/route';
import { GET as listConversations, POST as createConversation } from '../conversations/route';
import { GET as getConversation, PATCH as patchConversation } from '../conversations/[id]/route';
import { POST as streamChat } from '../chat/stream/route';

const jsonRequest = (body: unknown, method = 'POST', url = 'http://127.0.0.1/x') =>
  new Request(url, {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

describe('项目与会话归属路由（v7.40 M1）', () => {
  let db: DatabaseInstance;
  let container: ReturnType<typeof __buildContainerForTest>;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-web-v740-')));
    db = createDatabase(':memory:');
    container = __buildContainerForTest(db, createWebCipher());
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('项目 CRUD、摘要列表与删除解绑', async () => {
    const created = await createProject(
      jsonRequest({ name: '项目 A', instructions: '约定', knowledgeBaseIds: ['missing'] }),
    );
    expect(created.status).toBe(201);
    const project = (await created.json()).data;
    expect(project).toMatchObject({ name: '项目 A', knowledgeBaseIds: [] });

    const list = await listProjects(new Request('http://x/api/projects'));
    const projects = (await list.json()).data;
    expect(projects).toHaveLength(1);
    expect(projects[0]).toMatchObject({ id: project.id, conversationCount: 0, lastMessageAt: null });

    const assistantId = container.assistants.list()[0]!.id;
    const convRes = await createConversation(jsonRequest({ assistantId, projectId: project.id }));
    expect(convRes.status).toBe(201);
    const conversation = (await convRes.json()).data;
    expect(conversation.projectId).toBe(project.id);
    createMessageRepository(db).add({
      conversationId: conversation.id,
      role: 'user',
      content: '项目消息',
      status: 'completed',
    });

    const fetched = await getProject(new Request('http://x'), {
      params: Promise.resolve({ id: project.id }),
    });
    expect((await fetched.json()).data.name).toBe('项目 A');
    const patched = await patchProject(jsonRequest({ name: '项目 B', pinned: true }, 'PATCH'), {
      params: Promise.resolve({ id: project.id }),
    });
    expect((await patched.json()).data).toMatchObject({ name: '项目 B', pinned: true });

    const filtered = await listConversations(
      new Request(`http://x/api/conversations?kind=work&projectId=${project.id}`),
    );
    expect((await filtered.json()).data.map((c: { id: string }) => c.id)).toEqual([conversation.id]);

    const removed = await deleteProject(new Request('http://x', { method: 'DELETE' }), {
      params: Promise.resolve({ id: project.id }),
    });
    expect((await removed.json()).data).toEqual({ id: project.id, unbound: 1 });
    const after = await listConversations(new Request('http://x/api/conversations?kind=work&projectId=none'));
    expect((await after.json()).data.map((c: { id: string }) => c.id)).toContain(conversation.id);
    const detail = await getConversation(new Request('http://x'), {
      params: Promise.resolve({ id: conversation.id }),
    });
    expect((await detail.json()).data.projectId).toBeNull();
    expect(createMessageRepository(db).listByConversation(conversation.id)).toHaveLength(1);
  });

  it('会话 PATCH 移动项目 / 置顶 / 归档；空名称与不存在项目 422', async () => {
    const badName = await createProject(jsonRequest({ name: '   ' }));
    expect(badName.status).toBe(422);

    const project = (await (await createProject(jsonRequest({ name: 'P' }))).json()).data;
    const assistantId = container.assistants.list()[0]!.id;
    const conversation = (await (await createConversation(jsonRequest({ assistantId }))).json()).data;

    const missing = await createConversation(
      jsonRequest({ assistantId, projectId: 'missing-project' }),
    );
    expect(missing.status).toBe(422);

    const patched = await patchConversation(
      jsonRequest(
        { projectId: project.id, pinned: true, archivedAt: '2026-12-01T00:00:00.000Z' },
        'PATCH',
      ),
      { params: Promise.resolve({ id: conversation.id }) },
    );
    const moved = (await patched.json()).data;
    expect(moved).toMatchObject({
      projectId: project.id,
      pinned: true,
      archivedAt: '2026-12-01T00:00:00.000Z',
    });

    const archived = await listConversations(
      new Request(`http://x/api/conversations?kind=work&projectId=${project.id}`),
    );
    expect((await archived.json()).data).toEqual([]);
    const withArchived = await listConversations(
      new Request(`http://x/api/conversations?kind=work&projectId=${project.id}&includeArchived=1`),
    );
    expect((await withArchived.json()).data.map((c: { id: string }) => c.id)).toEqual([
      conversation.id,
    ]);

    const pet = (await (
      await createConversation(jsonRequest({ assistantId, kind: 'pet' }))
    ).json()).data;
    const petMoved = await patchConversation(
      jsonRequest({ projectId: project.id }, 'PATCH'),
      { params: Promise.resolve({ id: pet.id }) },
    );
    expect(petMoved.status).toBe(422);

    const missingStream = await streamChat(
      jsonRequest({ assistantId, content: 'hi', projectId: 'missing-project' }),
    );
    expect(missingStream.status).toBe(404);

    const missingPatch = await patchConversation(
      jsonRequest({ projectId: 'missing-project' }, 'PATCH'),
      { params: Promise.resolve({ id: conversation.id }) },
    );
    expect(missingPatch.status).toBe(422);
  });

  it('v7.42 工作目录绑定：创建 / 更新归一化 realpath，非法目录 422，null 解绑', async () => {
    const root = mkdtempSync(join(tmpdir(), 'wbfm-web-v742-'));
    try {
      const dir = join(root, 'workspace');
      mkdirSync(dir);
      const real = realpathSync(dir);

      const created = await createProject(
        jsonRequest({ name: '带目录', workingDirectory: dir }),
      );
      expect(created.status).toBe(201);
      const project = (await created.json()).data;
      expect(project.workingDirectory).toBe(real);

      const bad = await patchProject(jsonRequest({ workingDirectory: 'relative/dir' }, 'PATCH'), {
        params: Promise.resolve({ id: project.id }),
      });
      expect(bad.status).toBe(422);

      const missing = await createProject(
        jsonRequest({ name: '缺目录', workingDirectory: join(root, 'missing') }),
      );
      expect(missing.status).toBe(422);

      const cleared = await patchProject(jsonRequest({ workingDirectory: null }, 'PATCH'), {
        params: Promise.resolve({ id: project.id }),
      });
      expect(cleared.status).toBe(200);
      expect((await cleared.json()).data.workingDirectory).toBeNull();
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('v7.42 M3 工作目录可用性：未绑定 / 可用 / 目录删除后缺失', async () => {
    const unbound = (await (await createProject(jsonRequest({ name: '未绑定' }))).json()).data;
    const unboundRes = await getWorkingDirectoryStatus(new Request('http://x'), {
      params: Promise.resolve({ id: unbound.id }),
    });
    expect((await unboundRes.json()).data).toEqual({
      workingDirectory: null,
      available: false,
      reason: 'unbound',
    });

    const root = mkdtempSync(join(tmpdir(), 'wbfm-web-v742-status-'));
    try {
      const dir = join(root, 'work');
      mkdirSync(dir);
      const real = realpathSync(dir);
      const created = await createProject(
        jsonRequest({ name: '带目录', workingDirectory: dir }),
      );
      const project = (await created.json()).data;
      const params = { params: Promise.resolve({ id: project.id }) };
      const ok = await getWorkingDirectoryStatus(new Request('http://x'), params);
      expect((await ok.json()).data).toEqual({
        workingDirectory: real,
        available: true,
        reason: null,
      });

      rmSync(dir, { recursive: true });
      const missing = await getWorkingDirectoryStatus(new Request('http://x'), params);
      expect((await missing.json()).data).toEqual({
        workingDirectory: real,
        available: false,
        reason: 'missing',
      });
    } finally {
      rmSync(root, { recursive: true, force: true });
    }
  });

  it('历史会话候选统计与显式批量归入：按助手过滤、不覆盖已归属与私聊', async () => {
    const project = (await (await createProject(jsonRequest({ name: '历史目标' }))).json()).data;
    const other = (await (await createProject(jsonRequest({ name: '其他' }))).json()).data;
    const builtin = container.assistants.list();
    const a1 = builtin[0]!.id;
    const a2 = builtin.find((item) => item.id !== a1)?.id ?? a1;

    await createConversation(jsonRequest({ assistantId: a1 }));
    await createConversation(jsonRequest({ assistantId: a2 }));
    const archived = (await (await createConversation(jsonRequest({ assistantId: a1 }))).json()).data;
    await patchConversation(
      jsonRequest({ archivedAt: '2026-12-01T00:00:00.000Z' }, 'PATCH'),
      { params: Promise.resolve({ id: archived.id }) },
    );
    await createConversation(jsonRequest({ assistantId: a1, kind: 'pet' }));
    await createConversation(jsonRequest({ assistantId: a1, projectId: other.id }));

    const params = { params: Promise.resolve({ id: project.id }) };
    const candidates = await historyCandidates(new Request('http://x'), params);
    expect((await candidates.json()).data.total).toBe(2);

    const moved = await assignHistory(jsonRequest({ assistantId: a1 }), params);
    const movedBody = (await moved.json()).data;
    expect(movedBody.projectId).toBe(project.id);
    expect(movedBody.moved).toBe(a2 === a1 ? 2 : 1);

    const rest = await historyCandidates(new Request('http://x'), params);
    expect((await rest.json()).data.total).toBe(a2 === a1 ? 0 : 1);

    const bad = await assignHistory(jsonRequest({ assistantId: 'ghost' }), params);
    expect(bad.status).toBe(422);
  });
});
