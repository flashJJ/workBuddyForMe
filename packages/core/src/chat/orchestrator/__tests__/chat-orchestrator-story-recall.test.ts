import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDatabase,
  createModelRepository,
  createProviderRepository,
  createStoryEventRepo,
  createStoryReviewRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { createWebCipher, type SecretCipher } from '../../../secrets/cipher';
import { createAssistantsService } from '../../../services/assistant/assistant-service';
import { createSettingsService } from '../../../services/settings/settings-service';
import { createChatOrchestrator } from '../chat-orchestrator';
import type { OrchestratorEvent } from '../../base/types';

const at = '2026-12-09T12:00:00.000Z';

function sse(delta: Record<string, unknown>, finishReason?: string): string {
  return `data: ${JSON.stringify({ choices: [{ delta, ...(finishReason ? { finish_reason: finishReason } : {}) }] })}\n\n`
    + 'data: [DONE]\n\n';
}

async function drain(generator: AsyncGenerator<OrchestratorEvent>) {
  const events: OrchestratorEvent[] = [];
  for await (const event of generator) events.push(event);
  return events;
}

describe('单聊 story_recall 编排接线', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  let tempRoot: string;
  const requests: Array<{ url: string; body: Record<string, unknown> }> = [];
  const server = setupMsw();

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-v7-story-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    cipher = createWebCipher();
    requests.length = 0;
    const provider = createProviderRepository(db).create({ name: 'p', protocol: 'openai-compatible',
      baseUrl: 'https://api.example.com/v1', apiKeyCipher: '', enabled: true, sortOrder: 0 });
    const model = createModelRepository(db).create({ providerId: provider.id, modelId: 'chat',
      displayName: 'chat', capabilities: ['chat'], contextWindow: 4096 });
    createSettingsService({ db, cipher }).update({ defaultChatModelId: model.id });
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
  });

  it('普通 system 不预注故事；模型调用后才回灌当前助手的 confirmed 内容', async () => {
    const assistants = createAssistantsService({ db, cipher });
    const assistant = assistants.list()[0]!;
    assistants.update(assistant.id, { memoryEnabled: true, enabledTools: [] });
    createStoryEventRepo(db).insert({ id: 'e1', sourceType: 'performance', sourceKey: 'performance:e1',
      sourceEventId: 'e1', eventType: 'scene', title: '首演', occurredAt: at,
      createdAt: at, updatedAt: at });
    createStoryReviewRepo(db).insert({ id: 'r1', assistantId: assistant.id, weekKey: '2026-12-07',
      weekStart: 's', weekEnd: 'e', status: 'confirmed', title: '一周',
      content: '不应自动注入的回顾正文', createdAt: at, updatedAt: at },
    [{ eventId: 'e1', memoryId: null, sourceKey: 'performance:e1', meetingId: null }]);

    server.use(http.post('https://api.example.com/v1/chat/completions', async ({ request }) => {
      const body = await request.json() as {
        messages: Array<{ role: string; content: string }>;
      };
      requests.push({ url: request.url, body });
      if (body.messages.some((message) => message.role === 'tool')) {
        return new HttpResponse(sse({ content: '我查到了。' }), {
          headers: { 'content-type': 'text/event-stream' },
        });
      }
      if (body.messages[0]?.content.includes('长期记忆提取助手')) {
        return new HttpResponse(sse({ content: '[]' }), {
          headers: { 'content-type': 'text/event-stream' },
        });
      }
      return new HttpResponse(`data: ${JSON.stringify({ choices: [{ delta: { tool_calls: [
        { index: 0, id: 'call-story', type: 'function', function: {
          name: 'story_recall', arguments: '{"query":"首演"}' } },
      ] }, finish_reason: 'tool_calls' }] })}\n\ndata: [DONE]\n\n`, {
        headers: { 'content-type': 'text/event-stream' },
      });
    }));

    const orchestrator = createChatOrchestrator({ db, cipher });
    const events = await drain(orchestrator.streamChat({ assistantId: assistant.id,
      content: '回顾一下首演' }));
    await orchestrator.waitForBackgroundJobs();

    const firstBody = requests[0]!.body as {
      tools: Array<{ function: { name: string } }>;
      messages: Array<{ role: string; content: string }>;
    };
    expect(firstBody.tools.map((tool) => tool.function.name))
      .toContain('story_recall');
    expect(firstBody.messages[0]?.content).not.toContain('不应自动注入的回顾正文');
    const toolCall = events.find((event) => event.event === 'tool'
      && (event.data as { phase?: string }).phase === 'end');
    expect(toolCall?.data).toMatchObject({ status: 'ok', tool: 'story_recall' });
    const toolRequest = requests.find((request) => (request.body.messages as
      Array<{ role: string }>).some((message) => message.role === 'tool'));
    const messages = toolRequest!.body.messages as Array<{ role: string; content: string }>;
    expect(messages.at(-1)!.content).toContain('不应自动注入的回顾正文');
    expect(messages.at(-1)!.content).toContain('id=r1');
  });
});
