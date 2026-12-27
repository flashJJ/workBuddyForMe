import { describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  createDocumentRepository,
  createKnowledgeRepository,
  createModelRepository,
  createProjectRepository,
  createProviderRepository,
  createSettingsRepository,
  createTaskRunRepository,
  createWorkflowRepository,
} from '@wbfm/database';
import { createWebCipher } from '../secrets/cipher';
import type { ServiceDeps } from '../services/base/deps';
import { resolveConversationChatContext } from '../chat/context/project/project-context';
import { createOpsRuntime } from './execute';

function seed(db: ReturnType<typeof createDatabase>) {
  const provider = createProviderRepository(db).create({
    name: '供应',
    protocol: 'openai-compatible',
    baseUrl: 'https://api.example.com/v1',
    apiKeyCipher: '',
    enabled: true,
    sortOrder: 0,
  });
  const model = createModelRepository(db).create({
    providerId: provider.id,
    modelId: 'chat-a',
    capabilities: ['chat'],
    contextWindow: 8000,
  });
  const kbs = createKnowledgeRepository(db);
  const kbGlobal = kbs.create({ name: '全局库', chunkSize: 200, chunkOverlap: 20 });
  const kbAssistant = kbs.create({ name: '助手库', chunkSize: 200, chunkOverlap: 20 });
  const kbProject = kbs.create({ name: '项目库', chunkSize: 200, chunkOverlap: 20 });
  const project = createProjectRepository(db).create({
    name: '合同项目',
    instructions: '回答先给结论',
    workingDirectory: '/work/demo',
    knowledgeBaseIds: [kbProject.id],
  });
  createSettingsRepository(db).setJson('app-settings', {
    globalDefaultKnowledgeBaseIds: [kbGlobal.id],
    projectCapabilityScopes: { [project.id]: { allowedTools: ['current_time'] } },
  });
  const assistant = createAssistantRepository(db).create({
    name: '桌宠助手',
    emoji: null,
    color: null,
    systemPrompt: '',
    temperature: 1,
    topP: 1,
    maxTokens: null,
    modelId: model.id,
    memoryEnabled: false,
    knowledgeBaseIds: [kbAssistant.id],
    enabledTools: ['current_time', 'knowledge_search'],
    retrieveAlways: false,
    isBuiltin: false,
    sortOrder: 0,
  });
  const conversation = createConversationRepository(db).create({
    assistantId: assistant.id,
    projectId: project.id,
    kind: 'work',
  });
  const doc = createDocumentRepository(db).create({
    knowledgeBaseId: kbProject.id,
    filename: '报销.md',
    fileType: '.md',
    byteSize: 10,
    contentHash: 'hash-1',
  });
  createTaskRunRepository(db).createRun({
    conversationId: conversation.id,
    assistantId: assistant.id,
    goal: '整理报销',
    maxSteps: 3,
  });
  createWorkflowRepository(db).createWorkflow({ name: '报销工作流' });
  return { project, assistant, conversation, doc, kbProject, kbAssistant, kbGlobal };
}

describe('v7.56 WBFM Ops 只读命令与审计', () => {
  it('只读命令：list/describe 查询、参数校验、错误可操作、审计仅记摘要', async () => {
    const db = createDatabase(':memory:');
    try {
      const ctx = seed(db);
      const audits: Array<Record<string, unknown>> = [];
      const deps = {
        db,
        cipher: createWebCipher(),
        audit: { safeAppend: (input: Record<string, unknown>) => audits.push(input) },
      } as unknown as ServiceDeps;
      const runtime = createOpsRuntime(deps);

      const projects = await runtime.execute('project.list', {});
      expect(projects.ok).toBe(true);
      expect((projects.data as { items: unknown[] }).items).toHaveLength(1);

      const project = await runtime.execute('project.describe', { projectId: ctx.project.id });
      expect(project.ok).toBe(true);
      expect(project.data).toMatchObject({
        name: '合同项目',
        instructions: '回答先给结论',
        workingDirectory: '/work/demo',
        knowledgeBases: [{ id: ctx.kbProject.id, name: '项目库' }],
      });
      const knowledge = await runtime.execute('knowledge.describe', {
        knowledgeBaseId: ctx.kbProject.id,
      });
      expect(knowledge.data).toMatchObject({
        name: '项目库',
        documents: [{ id: ctx.doc.id, filename: '报销.md' }],
      });
      expect((await runtime.execute('task.list', {})).ok).toBe(true);
      expect((await runtime.execute('workflow.list', {})).ok).toBe(true);
      expect((await runtime.execute('schedule.list', {})).ok).toBe(true);
      expect((await runtime.execute('workspace.describe', {})).data).toMatchObject({
        withWorkingDirectory: 1,
      });

      const invalid = await runtime.execute('project.describe', {});
      expect(invalid).toMatchObject({ ok: false });
      expect(invalid.reason).toContain('invalid_args');
      expect(invalid.nextActions?.[0]).toContain('wbfm_describe');
      const unknown = await runtime.execute('nope.nope', {});
      expect(unknown.reason).toBe('command_not_found');
      const missing = await runtime.execute('project.describe', { projectId: 'ghost' });
      expect(missing.reason).toBe('project_not_found');

      const help = await runtime.help({ query: '知识库' });
      expect((help.data as { items: Array<{ id: string }> }).items.map((i) => i.id)).toContain(
        'knowledge.list',
      );
      const described = await runtime.describe({ commandId: 'project.list' });
      expect(described.data).toMatchObject({
        id: 'project.list',
        readonly: true,
        invoke: { tool: 'wbfm_explain' },
      });

      expect(audits.length).toBeGreaterThanOrEqual(8);
      expect(audits[0]).toMatchObject({
        kind: 'ops_command',
        actor: 'agent',
        tool: 'ops:project.list',
        reasonCode: 'ok',
      });
      expect(JSON.stringify(audits)).not.toContain('合同项目');
    } finally {
      db.close();
    }
  });

  it('wbfm_explain：复用有效语境/能力视图，输出知识库/工具/模型/被拦原因与下一步；ops 会话窄语境', async () => {
    const db = createDatabase(':memory:');
    try {
      const ctx = seed(db);
      const deps = { db, cipher: createWebCipher() } as unknown as ServiceDeps;
      const runtime = createOpsRuntime(deps);
      const explained = await runtime.explain({
        projectId: ctx.project.id,
        assistantId: ctx.assistant.id,
      });
      expect(explained.ok).toBe(true);
      const data = explained.data as {
        target: { projectName: string; assistantName: string };
        effective: {
          knowledgeBaseIds: string[];
          knowledgeBases: Array<{ id: string; name: string }>;
          tools: Array<{ id: string; available: boolean }>;
          model: { modelId: string | null; source: string; resolved: boolean };
          projectContextEnabled: boolean;
          memoryEnabled: boolean;
        };
        blocked: Array<{ id: string; reasonCode: string }>;
        nextActions: string[];
      };
      expect(data.target).toMatchObject({ projectName: '合同项目', assistantName: '桌宠助手' });
      expect(data.effective.knowledgeBaseIds).toEqual([
        ctx.kbProject.id,
        ctx.kbAssistant.id,
        ctx.kbGlobal.id,
      ]);
      expect(data.effective.knowledgeBases.map((kb) => kb.name)).toEqual([
        '项目库',
        '助手库',
        '全局库',
      ]);
      expect(data.effective.model).toMatchObject({ source: 'assistant', resolved: true });
      expect(data.effective.projectContextEnabled).toBe(true);
      expect(data.effective.memoryEnabled).toBe(false);
      // 项目收紧 exclude 了 knowledge_search，被拦原因必须可解释并给下一步
      expect(data.blocked.length).toBeGreaterThan(0);
      expect(data.nextActions.some((action) => action.includes('projectCapabilityScopes'))).toBe(true);

      // 经 wbfm_explain 分发只读命令
      const viaExplain = await runtime.explain({
        commandId: 'project.describe',
        args: { projectId: ctx.project.id },
      });
      expect(viaExplain.ok).toBe(true);
      expect(viaExplain.commandId).toBe('project.describe');

      // v7.56 指挥模式会话（ops）：窄语境，不继承项目/知识库/记忆
      const opsConversation = createConversationRepository(db).create({
        assistantId: ctx.assistant.id,
        projectId: ctx.project.id,
        kind: 'ops',
      });
      const opsContext = resolveConversationChatContext(deps, opsConversation, ctx.assistant);
      expect(opsContext.knowledgeBaseIds).toEqual([]);
      expect(opsContext.memoryEnabled).toBe(false);
      expect(opsContext.projectContextEnabled).toBe(false);
      expect(opsContext.petToolsOnly).toBe(true);
    } finally {
      db.close();
    }
  });
});
