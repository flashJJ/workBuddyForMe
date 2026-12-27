import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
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
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { createWebCipher, type SecretCipher } from '@wbfm/core/secrets';
import { createIngestionPipeline } from '@wbfm/core/ingestion';
import { __buildContainerForTest, __setContainerForTest } from '@/lib/server/container';
import { resolveTaskLaunchArtifacts } from '@/lib/server/task-launcher';

const encoder = new TextEncoder();
type OverrideModel = 'vision-a' | 'vision-b' | null;

describe('v7.54 任务启动：有效语境/模型覆盖/项目约定/知识检索接线', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  let tempRoot: string;
  const server = setupMsw();

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-v754-task-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    cipher = createWebCipher();
    server.use(
      http.post('https://api.example.com/v1/embeddings', async ({ request }) => {
        const body = (await request.json()) as { input: string[] };
        return HttpResponse.json({
          data: body.input.map((_text, index) => ({ index, embedding: [1, 0] })),
        });
      }),
    );
  });

  afterEach(() => {
    __setContainerForTest(null);
    db.close();
    resetDataRootForTest();
  });

  async function seed(conversationModel: OverrideModel = null) {
    const services = __buildContainerForTest(db, cipher);
    const provider = createProviderRepository(db).create({
      name: '测试供应',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKeyCipher: '',
      enabled: true,
      sortOrder: 0,
    });
    const models = createModelRepository(db);
    const embed = models.create({
      providerId: provider.id,
      modelId: 'embed-test',
      capabilities: ['embedding'],
      contextWindow: null,
    });
    const visionA = models.create({
      providerId: provider.id,
      modelId: 'vision-a',
      capabilities: ['chat', 'vision'],
      contextWindow: 32000,
    });
    const visionB = models.create({
      providerId: provider.id,
      modelId: 'vision-b',
      capabilities: ['chat', 'vision'],
      contextWindow: 32000,
    });
    const textOnly = models.create({
      providerId: provider.id,
      modelId: 'text-only',
      capabilities: ['chat'],
      contextWindow: 32000,
    });
    const kbs = createKnowledgeRepository(db);
    const kbGlobal = kbs.create({ name: '全局资料库', chunkSize: 200, chunkOverlap: 20 });
    const kbAssistant = kbs.create({ name: '助手资料库', chunkSize: 200, chunkOverlap: 20 });
    const kbProject = kbs.create({ name: '项目资料库', chunkSize: 200, chunkOverlap: 20 });
    createSettingsRepository(db).setJson('app-settings', {
      defaultEmbeddingModelId: embed.id,
      autoCompile: false,
      globalDefaultKnowledgeBaseIds: [kbGlobal.id],
    });
    const ingest = async (kbId: string, filename: string, content: string) => {
      const doc = createDocumentRepository(db).create({
        knowledgeBaseId: kbId,
        filename,
        fileType: '.txt',
        byteSize: 1,
        contentHash: `h-${filename}`,
      });
      await createIngestionPipeline({ db, cipher }).ingest({
        documentId: doc.id,
        buffer: encoder.encode(content),
      });
    };
    await ingest(kbGlobal.id, 'global.txt', '全局制度：年假制度规定入职满一年可休五天。');
    await ingest(kbAssistant.id, 'assistant.txt', '助手资料：苹果是红色的水果。');
    await ingest(kbProject.id, 'project.txt', '项目资料：报销需要提供发票与审批单。');

    const project = createProjectRepository(db).create({
      name: '合同项目',
      instructions: '回答先给结论，再列依据。',
      workingDirectory: tempRoot,
      knowledgeBaseIds: [kbProject.id],
    });
    const assistant = createAssistantRepository(db).create({
      name: '任务助手',
      emoji: null,
      color: null,
      systemPrompt: '',
      temperature: 1,
      topP: 1,
      maxTokens: null,
      modelId: textOnly.id,
      knowledgeBaseIds: [kbAssistant.id],
      enabledTools: ['current_time'],
      retrieveAlways: false,
      isBuiltin: false,
      sortOrder: 0,
    });
    const conversations = createConversationRepository(db);
    const conversation = conversations.create({
      assistantId: assistant.id,
      projectId: project.id,
    });
    if (conversationModel) {
      conversations.setModelId(conversation.id, conversationModel === 'vision-a' ? visionA.id : visionB.id);
    }
    const run = createTaskRunRepository(db).createRun({
      conversationId: conversation.id,
      assistantId: assistant.id,
      goal: '查一下项目报销要求',
      maxSteps: 6,
    });
    return { services, visionA, visionB, kbGlobal, kbAssistant, kbProject, assistant, conversation, run };
  }

  it('工作并集知识库 + 派生 knowledge_search + 模型覆盖 + 项目约定（不自动授予 workspacePath）', async () => {
    const ctx = await seed('vision-a');
    const artifacts = await resolveTaskLaunchArtifacts(ctx.services, ctx.run);
    expect(artifacts.knowledgeBaseIds).toEqual([
      ctx.kbProject.id,
      ctx.kbAssistant.id,
      ctx.kbGlobal.id,
    ]);
    expect(artifacts.knowledgeBaseNames).toEqual(['项目资料库', '助手资料库', '全局资料库']);
    expect(artifacts.allowedTools).toContain('knowledge_search');
    expect(artifacts.allowedTools).toContain('current_time');
    expect(artifacts.visionCapable).toBe(true);
    const effective = artifacts.capabilityView.effectiveCapability;
    expect(effective.knowledgeBases.available).toEqual(artifacts.knowledgeBaseIds);
    expect(effective.knowledgeBases.items.map((item) => item.sources)).toEqual([
      ['project'],
      ['assistant'],
      ['global'],
    ]);
    expect(effective.tools.derived).toContain('knowledge_search');
    expect(artifacts.contextBlock).toContain('【项目约定】');
    expect(artifacts.contextBlock).toContain('回答先给结论，再列依据。');
    expect(artifacts.contextBlock).toContain(tempRoot);
    expect(artifacts.contextBlock).toContain('不授予文件访问权限');
    // 项目工作目录只作路径参考：任务记录不被写入 workspacePath
    expect(ctx.run.workspacePath).toBeNull();
    expect(createTaskRunRepository(db).getRun(ctx.run.id)?.workspacePath).toBeNull();
  });

  it('会话模型覆盖与快照指纹：未覆盖按助手文本模型 422、覆盖视觉模型放行、换模型指纹变化', async () => {
    const ctx = await seed(null);
    await expect(resolveTaskLaunchArtifacts(ctx.services, ctx.run)).rejects.toThrow(/不具备视觉能力/);

    const conversations = createConversationRepository(db);
    conversations.setModelId(ctx.conversation.id, ctx.visionA.id);
    const first = await resolveTaskLaunchArtifacts(ctx.services, ctx.run);
    conversations.setModelId(ctx.conversation.id, ctx.visionB.id);
    const second = await resolveTaskLaunchArtifacts(ctx.services, ctx.run);
    expect(second.visionCapable).toBe(true);
    expect(second.capabilityView.sourceFingerprint).not.toBe(first.capabilityView.sourceFingerprint);
  });

  it('任务带有效知识库启动：knowledge_search 实际命中授权库片段（不再空转）', async () => {
    const ctx = await seed('vision-a');
    const artifacts = await resolveTaskLaunchArtifacts(ctx.services, ctx.run);
    const scripted = [
      { action: 'tool' as const, tool: 'knowledge_search', args: { query: '报销 发票', topK: 2 }, reason: '检索授权库' },
      { action: 'done' as const, reason: '已检索', message: '报销需要发票与审批单' },
    ];
    let cursor = 0;
    const events = ctx.services.taskRunner.start({
      run: ctx.run,
      planner: { decide: async () => scripted[Math.min(cursor++, scripted.length - 1)]! },
      allowedTools: artifacts.allowedTools,
      visionCapable: artifacts.visionCapable,
      capabilityView: artifacts.capabilityView,
      knowledgeBaseIds: artifacts.knowledgeBaseIds,
      ...(artifacts.knowledgeBaseNames ? { knowledgeBaseNames: artifacts.knowledgeBaseNames } : {}),
      retrieve: artifacts.retrieve,
      observeMode: 'tool',
      ...(artifacts.contextBlock ? { contextBlock: artifacts.contextBlock } : {}),
    });
    for await (const _event of events) {
      /* 消费观察流直到终态 */
    }
    const steps = createTaskRunRepository(db).listSteps(ctx.run.id);
    const action = steps.find((step) => step.kind === 'action' && step.toolName === 'knowledge_search');
    expect(action?.status).toBe('completed');
    expect(action?.resultJson).toContain('project.txt');
    expect(action?.resultJson).not.toContain('未绑定知识库');
  });
});
