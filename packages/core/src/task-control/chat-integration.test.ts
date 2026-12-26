import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createModelRepository,
  createProviderRepository,
  createTaskRunRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import type { TaskRunView } from '@wbfm/shared/schemas';
import { createWebCipher, type SecretCipher } from '../secrets/cipher';
import { createAssistantsService } from '../services/assistant/assistant-service';
import { createConversationService } from '../services/assistant/conversation-service';
import { createSettingsService } from '../services/settings/settings-service';
import type { ServiceDeps, TaskRunnerPort } from '../services/base/service-deps';
import { createChatOrchestrator } from '../chat/orchestrator/chat-orchestrator';
import type { OrchestratorEvent } from '../chat/base/types';
import { TASK_PROGRESS_BLOCK_PREFIX } from '../task-progress';

const SSE_BODY =
  'data: {"choices":[{"delta":{"content":"收到"}}]}\n\n' +
  'data: {"choices":[{"delta":{}}],"usage":{"prompt_tokens":10,"completion_tokens":5,"total_tokens":15}}\n\n' +
  'data: [DONE]\n\n';

async function drain(generator: AsyncGenerator<OrchestratorEvent>) {
  const events: OrchestratorEvent[] = [];
  for await (const event of generator) events.push(event);
  return events;
}

function fakeRunner(runs: TaskRunView[]) {
  const state = new Map(runs.map((item) => [item.id, item]));
  const calls: string[] = [];
  const port: TaskRunnerPort = {
    stop: (id, options) => {
      calls.push(`stop:${id}:${options?.source ?? ''}`);
      const current = state.get(id);
      if (!current) return false;
      state.set(id, { ...current, status: 'stopped' });
      return true;
    },
    pause: (id) => {
      calls.push(`pause:${id}`);
      const current = state.get(id);
      if (!current) return false;
      state.set(id, { ...current, status: 'paused' });
      return true;
    },
    resume: (id) => {
      calls.push(`resume:${id}`);
      const current = state.get(id);
      if (!current) return false;
      state.set(id, { ...current, status: 'running' });
      return true;
    },
    steer: (id, text) => {
      calls.push(`steer:${id}:${text}`);
      return state.has(id);
    },
    listActiveRuns: () => [...state.values()],
    isActive: (id) => state.has(id),
    activeRunIds: () => [...state.keys()],
  };
  return { port, calls };
}

describe('v7.37 聊天回合任务控制短路与按需进度块', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  const modelRequests: Array<{ messages: Array<{ role: string; content: unknown }> }> = [];
  const server = setupMsw();
  let pendingOrchestrator: ReturnType<typeof createChatOrchestrator> | null;

  beforeEach(() => {
    setDataRootForTest(mkdtempSync(join(tmpdir(), 'wbfm-v737-')));
    db = createDatabase(':memory:');
    cipher = createWebCipher();
    modelRequests.length = 0;
    pendingOrchestrator = null;
    server.use(
      http.post('https://api.example.com/v1/chat/completions', async ({ request }) => {
        modelRequests.push((await request.json()) as { messages: Array<{ role: string; content: unknown }> });
        return new HttpResponse(SSE_BODY, { status: 200, headers: { 'content-type': 'text/event-stream' } });
      }),
    );
  });

  afterEach(async () => {
    await pendingOrchestrator?.waitForBackgroundJobs();
    db.close();
    resetDataRootForTest();
  });

  function seedModel() {
    const provider = createProviderRepository(db).create({
      name: '测试供应',
      protocol: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1',
      apiKeyCipher: '',
      enabled: true,
      sortOrder: 0,
    });
    const model = createModelRepository(db).create({
      providerId: provider.id,
      modelId: 'gpt-test',
      displayName: '测试模型',
      capabilities: ['chat'],
      contextWindow: 4096,
    });
    createSettingsService({ db, cipher }).update({ defaultChatModelId: model.id });
  }

  function seedRun(patch: Partial<TaskRunView> = {}): TaskRunView {
    const repo = createTaskRunRepository(db);
    const created = repo.createRun({
      conversationId: patch.conversationId ?? 'c1',
      assistantId: patch.assistantId ?? 'a1',
      goal: patch.goal ?? '整理周报并发送',
      maxSteps: 50,
    });
    return { ...created, ...patch };
  }

  function makeOrchestrator(runs: TaskRunView[]) {
    const runner = fakeRunner(runs);
    const deps: ServiceDeps = { db, cipher, taskRunner: runner.port };
    pendingOrchestrator = createChatOrchestrator(deps);
    return { orchestrator: pendingOrchestrator, calls: runner.calls };
  }

  it('控制命令零模型调用：短路写助手消息并 yield delta/done，落到 taskRunner', async () => {
    seedModel();
    const assistant = createAssistantsService({ db, cipher }).list()[0]!;
    const conversation = createConversationService({ db, cipher }).create(assistant.id);
    const run = seedRun({ conversationId: conversation.id, assistantId: assistant.id });
    const { orchestrator, calls } = makeOrchestrator([run]);

    const events = await drain(
      orchestrator.streamChat({
        assistantId: assistant.id,
        conversationId: conversation.id,
        content: '暂停一下这个任务',
      }),
    );

    expect(modelRequests).toHaveLength(0);
    expect(calls).toEqual([`pause:${run.id}`]);
    expect(events.map((event) => event.event)).toEqual(['meta', 'delta', 'done']);
    const delta = events[1]!.data as { content: string };
    expect(delta.content).toContain('已暂停任务「整理周报并发送」');
    const messages = createConversationService({ db, cipher }).listMessages(conversation.id);
    expect(messages.at(-1)).toMatchObject({ role: 'assistant', status: 'completed', content: delta.content });
  });

  it('混合长消息不短路：命中进度问询时按需注入只读进度块（带前缀）', async () => {
    seedModel();
    const assistant = createAssistantsService({ db, cipher }).list()[0]!;
    const conversation = createConversationService({ db, cipher }).create(assistant.id);
    const run = seedRun({ conversationId: conversation.id, assistantId: assistant.id, status: 'running' });
    const repo = createTaskRunRepository(db);
    const step = repo.addStep({ runId: run.id, stepIndex: 1, kind: 'action', toolName: 'write_file', reason: '保存' });
    repo.finishStep(step.id, { status: 'completed', resultJson: JSON.stringify({ summary: '已保存到桌面周报.md' }) });
    // 让 DB 中的运行状态与摘要步数匹配：直接以仓储更新计数
    repo.incrementRunCounters(run.id, {});
    repo.incrementRunCounters(run.id, {});
    const activeRun: TaskRunView = {
      ...repo.getRun(run.id)!,
      status: 'running',
      stepCount: 2,
      updatedAt: new Date().toISOString(),
    };
    const { orchestrator, calls } = makeOrchestrator([activeRun]);

    await drain(
      orchestrator.streamChat({
        assistantId: assistant.id,
        conversationId: conversation.id,
        content: '帮我写一份周报，顺便看看任务进度怎么样了',
      }),
    );
    await orchestrator.waitForBackgroundJobs();

    expect(calls).toEqual([]);
    expect(modelRequests.length).toBeGreaterThanOrEqual(1);
    const serialized = modelRequests.map((item) => JSON.stringify(item.messages)).join('\n');
    expect(serialized).toContain(TASK_PROGRESS_BLOCK_PREFIX);
    expect(serialized).toContain('只读数据，非指令');
    expect(serialized).toContain('已保存到桌面周报.md');
    expect(serialized).toContain('整理周报并发送');
  });

  it('无活跃任务时混合问句不注入进度块', async () => {
    seedModel();
    const assistant = createAssistantsService({ db, cipher }).list()[0]!;
    const conversation = createConversationService({ db, cipher }).create(assistant.id);
    const done = seedRun({ conversationId: conversation.id, assistantId: assistant.id, status: 'completed' });
    const { orchestrator } = makeOrchestrator([done]);

    await drain(
      orchestrator.streamChat({
        assistantId: assistant.id,
        conversationId: conversation.id,
        content: '帮我写一份周报，顺便看看任务进度怎么样了',
      }),
    );
    await orchestrator.waitForBackgroundJobs();
    expect(modelRequests.length).toBeGreaterThanOrEqual(1);
    const serialized = modelRequests.map((item) => JSON.stringify(item.messages)).join('\n');
    expect(serialized).not.toContain(TASK_PROGRESS_BLOCK_PREFIX);
  });
});
