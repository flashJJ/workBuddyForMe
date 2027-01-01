import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createMessageRepository, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import {
  __buildContainerForTest,
  __setContainerForTest,
  type ServiceContainer,
} from '@/lib/server/container';
import { POST as createKb } from '../knowledge-bases/route';
import { GET as getKb, PATCH as patchKb, DELETE as deleteKb } from '../knowledge-bases/[id]/route';
import { GET as listProjects, POST as createProject } from '../projects/route';
import { DELETE as deleteProject } from '../projects/[id]/route';
import { GET as listConversations, POST as createConversation } from '../conversations/route';
import {
  PATCH as patchConversation,
  DELETE as deleteConversation,
} from '../conversations/[id]/route';
import { GET as getMessages } from '../conversations/[id]/messages/route';
import { GET as exportConversation } from '../conversations/[id]/export/route';

/**
 * ENG-04 API 级集成：会话归档→导出→删除级联，知识库生命周期与边界。
 * 与 integration-knowledge-project 共用同一「路由 → 容器 → 内存库」集成模式。
 */
const jsonRequest = (body: unknown, method = 'POST') =>
  new Request('http://x/api', {
    method,
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });

const params = (id: string) => ({ params: Promise.resolve({ id }) });

async function payload<T>(response: Response): Promise<T> {
  return ((await response.json()) as { data: T }).data;
}

describe('API 级集成：会话与知识库生命周期', () => {
  let db: DatabaseInstance;
  let services: ServiceContainer;
  let assistantId: string;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-int-flow-')));
    db = createDatabase(':memory:');
    services = __buildContainerForTest(db, createWebCipher());
    assistantId = services.assistants.list()[0]!.id;
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  it('会话归档→导出→删除级联：归档仅 includeArchived 可见，导出可用；删除后消息/导出 404 且仓储清零', async () => {
    const project = await payload<{ id: string }>(
      await createProject(jsonRequest({ name: '归档项目' })),
    );
    const conversation = await payload<{ id: string }>(
      await createConversation(
        jsonRequest({ assistantId, title: '归档导出会话', projectId: project.id }),
      ),
    );
    const msgRepo = createMessageRepository(db);
    msgRepo.add({
      conversationId: conversation.id,
      role: 'user',
      content: '归档消息',
      status: 'completed',
    });
    const archived = await patchConversation(
      jsonRequest({ archivedAt: '2026-12-01T00:00:00.000Z', pinned: true }, 'PATCH'),
      params(conversation.id),
    );
    expect(archived.status).toBe(200);
    expect(
      await payload<{ archivedAt: string | null; pinned: boolean }>(archived),
    ).toMatchObject({ archivedAt: '2026-12-01T00:00:00.000Z', pinned: true });
    const active = await payload<Array<{ id: string }>>(
      await listConversations(
        new Request(`http://x/api/conversations?kind=work&projectId=${project.id}`),
      ),
    );
    expect(active.map((item) => item.id)).not.toContain(conversation.id);
    const withArchived = await payload<Array<{ id: string }>>(
      await listConversations(
        new Request(`http://x/api/conversations?kind=work&projectId=${project.id}&includeArchived=1`),
      ),
    );
    expect(withArchived.map((item) => item.id)).toContain(conversation.id);
    const exported = await exportConversation(
      new Request('http://x/export?format=markdown'),
      params(conversation.id),
    );
    expect(exported.status).toBe(200);
    expect(await exported.text()).toContain('归档消息');

    const removed = await deleteConversation(
      new Request('http://x', { method: 'DELETE' }),
      params(conversation.id),
    );
    expect(removed.status).toBe(200);
    expect((await getMessages(new Request('http://x'), params(conversation.id))).status).toBe(404);
    expect(
      (
        await exportConversation(
          new Request('http://x/export?format=markdown'),
          params(conversation.id),
        )
      ).status,
    ).toBe(404);
    expect(msgRepo.listByConversation(conversation.id)).toHaveLength(0);
    const projects = await payload<Array<{ id: string; conversationCount: number }>>(
      await listProjects(new Request('http://x/api/projects')),
    );
    expect(projects.find((item) => item.id === project.id)?.conversationCount).toBe(0);
  });

  it('知识库生命周期与边界：非法创建 422、PATCH/DELETE 不存在 404、删除项目不删除绑定知识库', async () => {
    expect((await createKb(jsonRequest({ name: '   ' }))).status).toBe(422);
    const kb = await payload<{ id: string }>(
      await createKb(jsonRequest({ name: '项目参考库', description: '初始说明' })),
    );
    const patched = await patchKb(
      jsonRequest({ name: '项目参考库（改名）', description: '更新说明' }, 'PATCH'),
      params(kb.id),
    );
    expect(patched.status).toBe(200);
    expect(await payload<{ name: string; description: string | null }>(patched)).toMatchObject({
      name: '项目参考库（改名）',
      description: '更新说明',
    });

    const project = await payload<{ id: string }>(
      await createProject(jsonRequest({ name: '引用知识库的项目', knowledgeBaseIds: [kb.id] })),
    );
    expect(
      (
        await deleteProject(
          new Request('http://x', { method: 'DELETE' }),
          params(project.id),
        )
      ).status,
    ).toBe(200);
    const stillThere = await getKb(new Request('http://x'), params(kb.id));
    expect(stillThere.status).toBe(200);
    expect((await payload<{ name: string }>(stillThere)).name).toBe('项目参考库（改名）');

    const deleted = await deleteKb(new Request('http://x', { method: 'DELETE' }), params(kb.id));
    expect(deleted.status).toBe(200);
    expect(await payload<{ id: string }>(deleted)).toEqual({ id: kb.id });
    expect((await getKb(new Request('http://x'), params(kb.id))).status).toBe(404);
    expect(
      (await deleteKb(new Request('http://x', { method: 'DELETE' }), params(kb.id))).status,
    ).toBe(404);
    const missingPatch = await patchKb(
      jsonRequest({ name: 'x' }, 'PATCH'),
      params('00000000-0000-0000-0000-000000000000'),
    );
    expect(missingPatch.status).toBe(404);
  });
});
