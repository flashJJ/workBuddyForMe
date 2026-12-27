import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAgentRunRepository,
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  createKnowledgeRepository,
  createProjectRepository,
  createSettingsRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher, type SecretCipher } from '@wbfm/core/secrets';
import type { ServiceDeps } from '@wbfm/core/services';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import {
  buildCollabParentCapability,
  createAgentPlanContextResolver,
  createAgentTaskContextResolver,
  resolveCollabRunContext,
  type AgentClientsFactoryDeps,
} from '../agent-clients-provider';

interface AssistantSeed {
  name: string;
  enabledTools: string[];
}

function makeAssistant(db: DatabaseInstance, seed: AssistantSeed, knowledgeBaseIds: string[]) {
  return createAssistantRepository(db).create({
    name: seed.name,
    emoji: null,
    color: null,
    systemPrompt: '',
    temperature: 1,
    topP: 1,
    maxTokens: null,
    modelId: null,
    knowledgeBaseIds,
    enabledTools: seed.enabledTools,
    retrieveAlways: false,
    isBuiltin: false,
    sortOrder: 0,
  });
}

describe('v7.54 协作/工作流语境：有效并集、节点覆盖与父快照同源', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  let tempRoot: string;
  let factory: AgentClientsFactoryDeps;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-v754-collab-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    cipher = createWebCipher();
    const services = __buildContainerForTest(db, cipher);
    const deps = {
      db,
      cipher,
      skills: services.skills,
      mcp: services.mcp,
      audit: services.audit,
      workPlans: services.workPlans,
    } as unknown as ServiceDeps;
    factory = {
      deps,
      runtime: services.runtime,
      assistants: services.assistants,
      knowledgeBases: services.knowledgeBases,
    };
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  function seed() {
    const kbs = createKnowledgeRepository(db);
    const kbGlobal = kbs.create({ name: '全局资料库', chunkSize: 200, chunkOverlap: 20 });
    const kbAssistant = kbs.create({ name: '助手资料库', chunkSize: 200, chunkOverlap: 20 });
    const kbProject = kbs.create({ name: '项目资料库', chunkSize: 200, chunkOverlap: 20 });
    const kbOverride = kbs.create({ name: '节点资料库', chunkSize: 200, chunkOverlap: 20 });
    createSettingsRepository(db).setJson('app-settings', {
      globalDefaultKnowledgeBaseIds: [kbGlobal.id],
    });
    const project = createProjectRepository(db).create({
      name: '合同项目',
      instructions: '项目约定：输出表格化。',
      knowledgeBaseIds: [kbProject.id],
    });
    const assistant = makeAssistant(db, { name: '协作助手', enabledTools: ['current_time'] }, [
      kbAssistant.id,
    ]);
    const conversation = createConversationRepository(db).create({
      assistantId: assistant.id,
      projectId: project.id,
    });
    const run = createAgentRunRepository(db).create({
      assistantId: assistant.id,
      goal: '整理报销流程',
      conversationId: conversation.id,
    });
    return { kbGlobal, kbAssistant, kbProject, kbOverride, project, assistant, conversation, run };
  }

  it('同一配置：规划提示与工具域并入全局默认/项目并集，派生 knowledge 工具域', () => {
    const ctx = seed();
    const resolved = resolveCollabRunContext(factory, ctx.run);
    expect(resolved.knowledgeBaseIds).toEqual([
      ctx.kbProject.id,
      ctx.kbAssistant.id,
      ctx.kbGlobal.id,
    ]);
    expect(resolved.knowledgeBaseHints).toEqual([
      { id: ctx.kbProject.id, name: '项目资料库' },
      { id: ctx.kbAssistant.id, name: '助手资料库' },
      { id: ctx.kbGlobal.id, name: '全局资料库' },
    ]);
    expect(resolved.availableToolScopes).toEqual(['current_time', 'knowledge']);

    const plan = createAgentPlanContextResolver(factory)(ctx.run);
    expect(plan.availableToolScopes).toEqual(['current_time', 'knowledge']);
    expect(plan.knowledgeBaseHints.map((hint) => hint.id)).toEqual(resolved.knowledgeBaseIds);
  });

  it('节点显式覆盖整组替换并集；父快照与有效库同源派生 knowledge_search', () => {
    const ctx = seed();
    const resolved = resolveCollabRunContext(factory, ctx.run);
    const parent = buildCollabParentCapability(factory, ctx.assistant, resolved);
    expect(parent.allowedTools).toContain('knowledge_search');
    expect(parent.allowedTools).toContain('current_time');
    expect(parent.effectiveCapability.tools.derived).toContain('knowledge_search');

    const overridden = resolveCollabRunContext(factory, ctx.run, {
      knowledgeBaseIds: [ctx.kbOverride.id],
    });
    expect(overridden.knowledgeBaseIds).toEqual([ctx.kbOverride.id]);
    expect(overridden.knowledgeBaseHints).toEqual([
      { id: ctx.kbOverride.id, name: '节点资料库' },
    ]);
    const overrideParent = buildCollabParentCapability(factory, ctx.assistant, overridden);
    expect(overrideParent.allowedTools).toContain('knowledge_search');
    expect(overrideParent.effectiveCapability.knowledgeBases.available).toEqual([
      ctx.kbOverride.id,
    ]);

    // 纯对话助手（工具作用域 none）即使有有效知识库也不派生 knowledge_search
    const chatOnly = makeAssistant(db, { name: '纯对话', enabledTools: [] }, []);
    const chatRun = createAgentRunRepository(db).create({
      assistantId: chatOnly.id,
      goal: '纯对话协作',
      conversationId: ctx.conversation.id,
    });
    const chatResolved = resolveCollabRunContext(factory, chatRun);
    expect(chatResolved.availableToolScopes).toEqual([]);
    expect(
      buildCollabParentCapability(factory, chatOnly, chatResolved).allowedTools,
    ).not.toContain('knowledge_search');
  });

  it('协作任务上下文注入项目约定；Flow 无会话不注入', async () => {
    const ctx = seed();
    const block = await createAgentTaskContextResolver(factory)(ctx.run);
    expect(block).toContain('【项目约定】');
    expect(block).toContain('项目约定：输出表格化。');

    const flowRun = createAgentRunRepository(db).create({
      assistantId: ctx.assistant.id,
      goal: 'flow 节点（无会话）',
    });
    expect(await createAgentTaskContextResolver(factory)(flowRun)).toBeNull();
  });
});
