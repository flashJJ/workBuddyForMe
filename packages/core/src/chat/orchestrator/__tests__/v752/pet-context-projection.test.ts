import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  createKnowledgeRepository,
  createMemoryRepository,
  createModelRepository,
  createProviderRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { PET_CHAT_SYSTEM_PROMPT } from '@wbfm/shared/schemas';
import { createWebCipher, type SecretCipher } from '../../../../secrets/cipher';
import { createSettingsService } from '../../../../services/settings/settings-service';
import { createChatOrchestrator } from '../../chat-orchestrator';
import { SSE_BODY, drain } from '../fixtures/chat-orchestrator-fixtures';

interface ChatRequestBody {
  messages: Array<{ role: string; content: string }>;
  tools?: unknown[];
}

describe('v7.52 桌宠投影前移与全局默认知识库', () => {
  let db: DatabaseInstance;
  let cipher: SecretCipher;
  let tempRoot: string;
  let orchestrator: ReturnType<typeof createChatOrchestrator> | null;
  const requests: ChatRequestBody[] = [];
  const server = setupMsw();

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-v752-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    cipher = createWebCipher();
    orchestrator = null;
    requests.length = 0;
    server.use(
      http.post('https://api.example.com/v1/chat/completions', async ({ request }) => {
        requests.push((await request.json()) as ChatRequestBody);
        return new HttpResponse(SSE_BODY, {
          headers: { 'content-type': 'text/event-stream' },
        });
      }),
    );
  });

  afterEach(async () => {
    await orchestrator?.waitForBackgroundJobs();
    db.close();
    resetDataRootForTest();
  });

  function seedProvider() {
    const providers = createProviderRepository(db);
    const provider = providers.create({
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
    return model;
  }

  function seedAssistant(
    overrides: { knowledgeBaseIds?: string[]; memoryEnabled?: boolean } = {},
  ) {
    return createAssistantRepository(db).create({
      name: '雪团',
      emoji: null,
      color: null,
      systemPrompt: '',
      temperature: 1,
      topP: 1,
      maxTokens: null,
      modelId: null,
      knowledgeBaseIds: overrides.knowledgeBaseIds ?? [],
      enabledTools: ['web_search'],
      retrieveAlways: true,
      memoryEnabled: overrides.memoryEnabled ?? true,
      isBuiltin: false,
      sortOrder: 0,
    });
  }

  it('私聊零 RAG / 零 citations / 零记忆意图 / 零项目上下文，仅宠物提示词与工具', async () => {
    seedProvider();
    const kb = createKnowledgeRepository(db).create({
      name: '工作库',
      chunkSize: 500,
      chunkOverlap: 80,
    });
    const assistant = seedAssistant({ knowledgeBaseIds: [kb.id] });
    const pet = createConversationRepository(db).create({
      assistantId: assistant.id,
      title: '和她说',
      kind: 'pet',
    });
    const retrieve = vi.fn(async () => null);
    orchestrator = createChatOrchestrator({ db, cipher });

    const events = await drain(
      orchestrator.streamChat({
        assistantId: assistant.id,
        conversationId: pet.id,
        content: '记住我喜欢猫',
        retrieve,
      }),
    );
    await orchestrator.waitForBackgroundJobs();

    expect(retrieve).not.toHaveBeenCalled();
    expect(events.some((event) => event.event === 'citations')).toBe(false);
    expect(events.at(-1)?.event).toBe('done');
    // 私聊不执行「记住」意图，也不触发回合后工作记忆抽取
    expect(createMemoryRepository(db).list()).toHaveLength(0);
    const requestBody = requests[0]!;
    const systemPrompt = requestBody.messages[0]!.content;
    expect(systemPrompt).toContain(PET_CHAT_SYSTEM_PROMPT.split('\n')[0]!);
    expect(systemPrompt).not.toContain('【项目约定】');
    expect(JSON.stringify(requestBody.tools ?? [])).not.toContain('knowledge_search');
  });

  it('工作会话默认继承全局默认知识库并进入检索；同一助手的私聊仍不检索', async () => {
    seedProvider();
    const kbG = createKnowledgeRepository(db).create({
      name: '全局默认库',
      chunkSize: 500,
      chunkOverlap: 80,
    });
    createSettingsService({ db, cipher }).update({
      globalDefaultKnowledgeBaseIds: [kbG.id],
    });
    const assistant = seedAssistant({ knowledgeBaseIds: [], memoryEnabled: false });
    const conversationRepo = createConversationRepository(db);
    const work = conversationRepo.create({
      assistantId: assistant.id,
      title: '工作会话',
      kind: 'work',
    });
    const pet = conversationRepo.create({
      assistantId: assistant.id,
      title: '和她说',
      kind: 'pet',
    });
    orchestrator = createChatOrchestrator({ db, cipher });

    const retrieve = vi.fn(async (_query: string, _assistant: { knowledgeBaseIds: string[] }) => null);
    await drain(
      orchestrator.streamChat({
        assistantId: assistant.id,
        conversationId: work.id,
        content: '查一下资料',
        retrieve,
      }),
    );
    await orchestrator.waitForBackgroundJobs();
    expect(retrieve).toHaveBeenCalledTimes(1);
    expect(retrieve.mock.calls[0]![1].knowledgeBaseIds).toEqual([kbG.id]);

    const petRetrieve = vi.fn(async (_query: string, _assistant: { knowledgeBaseIds: string[] }) => null);
    await drain(
      orchestrator.streamChat({
        assistantId: assistant.id,
        conversationId: pet.id,
        content: '聊聊天',
        retrieve: petRetrieve,
      }),
    );
    await orchestrator.waitForBackgroundJobs();
    expect(petRetrieve).not.toHaveBeenCalled();
  });
});
