import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createChunkRepository,
  createDatabase,
  createDocumentRepository,
  createMessageRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '@wbfm/core/secrets';
import {
  __buildContainerForTest,
  __setContainerForTest,
  type ServiceContainer,
} from '@/lib/server/container';
import { GET as listKbs, POST as createKb } from '../knowledge-bases/route';
import { GET as getKb, DELETE as deleteKb } from '../knowledge-bases/[id]/route';
import { GET as listDocs } from '../knowledge-bases/[id]/documents/route';
import { POST as createProject } from '../projects/route';
import { GET as getProject, PATCH as patchProject, DELETE as deleteProject } from '../projects/[id]/route';
import {
  GET as historyCandidates,
  POST as assignHistory,
} from '../projects/[id]/assign-conversations/route';
import { GET as listConversations, POST as createConversation } from '../conversations/route';
import { GET as getConversation } from '../conversations/[id]/route';
import { GET as getMessages } from '../conversations/[id]/messages/route';
import { GET as exportConversation } from '../conversations/[id]/export/route';
import { GET as getAssistant, PATCH as patchAssistant } from '../assistants/[id]/route';
import { GET as getSettings } from '../settings/route';

/**
 * ENG-04 API 级集成：知识库删除级联与引用清理、项目历史会话归入/解绑。
 * 走完整「路由守卫 → 容器服务 → 仓储」链路；会话/知识库生命周期边界见 integration-conversation-flow。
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

describe('API 级集成：知识库与项目级联业务流', () => {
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

  it('知识库删除级联：文档/分片归零、项目/助手/全局默认引用同步清理、GET 变 404', async () => {
    const kb = await payload<{ id: string }>(
      await createKb(jsonRequest({ name: '级联验证库', description: '待删除' })),
    );
    const docRepo = createDocumentRepository(db);
    const doc = docRepo.create({
      knowledgeBaseId: kb.id,
      filename: 'cascade.md',
      fileType: 'md',
      byteSize: 16,
      contentHash: 'cascade-hash',
      source: 'upload',
    });
    createChunkRepository(db).bulkInsert(doc.id, [
      { ordinal: 0, content: '级联分片内容', charStart: 0, charEnd: 6, pageNo: 1, paragraphNo: 1 },
    ]);
    docRepo.setStatus(doc.id, 'indexed', { chunkCount: 1, indexedAt: '2026-01-02T00:00:00.000Z' });

    const project = await payload<{ id: string; knowledgeBaseIds: string[] }>(
      await createProject(jsonRequest({ name: '绑定该库的项目', knowledgeBaseIds: [kb.id] })),
    );
    expect(project.knowledgeBaseIds).toEqual([kb.id]);
    const boundAssistant = await patchAssistant(
      jsonRequest({ knowledgeBaseIds: [kb.id] }, 'PATCH'),
      params(assistantId),
    );
    expect(boundAssistant.status).toBe(200);
    services.settings.update({ globalDefaultKnowledgeBaseIds: [kb.id] });
    const beforeSettings = await payload<{ globalDefaultKnowledgeBaseIds?: string[] }>(
      await getSettings(new Request('http://x/api/settings')),
    );
    expect(beforeSettings.globalDefaultKnowledgeBaseIds).toContain(kb.id);
    const beforeDocs = await payload<Array<{ id: string }>>(
      await listDocs(new Request('http://x'), params(kb.id)),
    );
    expect(beforeDocs.map((item) => item.id)).toEqual([doc.id]);

    const deleted = await deleteKb(new Request('http://x', { method: 'DELETE' }), params(kb.id));
    expect(deleted.status).toBe(200);
    expect(await payload<{ id: string }>(deleted)).toEqual({ id: kb.id });
    expect((await getKb(new Request('http://x'), params(kb.id))).status).toBe(404);
    const kbs = await payload<Array<{ id: string }>>(
      await listKbs(new Request('http://x/api/knowledge-bases')),
    );
    expect(kbs.map((item) => item.id)).not.toContain(kb.id);

    expect(createDocumentRepository(db).listByKnowledgeBase(kb.id)).toHaveLength(0);
    expect(createChunkRepository(db).countByDocument(doc.id)).toBe(0);
    const projectAfter = await payload<{ knowledgeBaseIds: string[] }>(
      await getProject(new Request('http://x'), params(project.id)),
    );
    expect(projectAfter.knowledgeBaseIds).toEqual([]);
    const assistantAfter = await payload<{ knowledgeBaseIds: string[] }>(
      await getAssistant(new Request('http://x'), params(assistantId)),
    );
    expect(assistantAfter.knowledgeBaseIds).not.toContain(kb.id);
    const settingsAfter = await payload<{ globalDefaultKnowledgeBaseIds?: string[] }>(
      await getSettings(new Request('http://x/api/settings')),
    );
    expect(settingsAfter.globalDefaultKnowledgeBaseIds ?? []).not.toContain(kb.id);
  });

  it('项目历史会话归入链：候选统计 → 批量归入 → 改名 → 删除项目解绑且消息与导出保留', async () => {
    const project = await payload<{ id: string }>(
      await createProject(jsonRequest({ name: '历史归档项目' })),
    );
    const first = await payload<{ id: string }>(
      await createConversation(jsonRequest({ assistantId, title: '历史会话一' })),
    );
    const second = await payload<{ id: string }>(
      await createConversation(jsonRequest({ assistantId, title: '历史会话二' })),
    );
    const pet = await payload<{ id: string }>(
      await createConversation(jsonRequest({ assistantId, title: '私聊会话', kind: 'pet' })),
    );
    const msgRepo = createMessageRepository(db);
    msgRepo.add({
      conversationId: first.id,
      role: 'user',
      content: '项目历史问题',
      status: 'completed',
    });
    msgRepo.add({
      conversationId: first.id,
      role: 'assistant',
      content: '项目历史回答',
      status: 'completed',
    });

    const candidates = await payload<{
      total: number;
      byAssistant: Array<{ assistantId: string; count: number }>;
    }>(await historyCandidates(new Request('http://x'), params(project.id)));
    expect(candidates.total).toBe(2);
    expect(candidates.byAssistant.find((row) => row.assistantId === assistantId)?.count).toBe(2);
    const moved = await payload<{ projectId: string; moved: number }>(
      await assignHistory(jsonRequest({ assistantId }), params(project.id)),
    );
    expect(moved).toMatchObject({ projectId: project.id, moved: 2 });
    const remaining = await payload<{ total: number }>(
      await historyCandidates(new Request('http://x'), params(project.id)),
    );
    expect(remaining.total).toBe(0);
    for (const conversation of [first, second]) {
      const assigned = await payload<{ projectId: string | null }>(
        await getConversation(new Request('http://x'), params(conversation.id)),
      );
      expect(assigned.projectId).toBe(project.id);
    }
    const petAfter = await payload<{ projectId: string | null }>(
      await getConversation(new Request('http://x'), params(pet.id)),
    );
    expect(petAfter.projectId).toBeNull();

    const renamed = await patchProject(
      jsonRequest({ name: '历史归档项目（改）' }, 'PATCH'),
      params(project.id),
    );
    expect(renamed.status).toBe(200);
    expect((await payload<{ name: string }>(renamed)).name).toBe('历史归档项目（改）');
    const removed = await deleteProject(
      new Request('http://x', { method: 'DELETE' }),
      params(project.id),
    );
    expect(removed.status).toBe(200);
    expect(await payload<{ id: string; unbound: number }>(removed)).toEqual({
      id: project.id,
      unbound: 2,
    });

    const unbound = await payload<{ projectId: string | null }>(
      await getConversation(new Request('http://x'), params(first.id)),
    );
    expect(unbound.projectId).toBeNull();
    const messages = await payload<Array<{ content: string }>>(
      await getMessages(new Request('http://x'), params(first.id)),
    );
    expect(messages.map((message) => message.content)).toEqual(['项目历史问题', '项目历史回答']);
    const exported = await exportConversation(
      new Request('http://x/export?format=markdown'),
      params(first.id),
    );
    expect(exported.status).toBe(200);
    const markdown = await exported.text();
    expect(markdown).toContain('历史会话一');
    expect(markdown).toContain('项目历史问题');
    const ungrouped = await payload<Array<{ id: string }>>(
      await listConversations(
        new Request('http://x/api/conversations?kind=work&projectId=none'),
      ),
    );
    expect(ungrouped.map((item) => item.id)).toEqual(
      expect.arrayContaining([first.id, second.id]),
    );
  });
});
