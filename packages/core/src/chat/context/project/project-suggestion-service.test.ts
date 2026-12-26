import { beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  createMessageRepository,
  createProjectRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { createProjectSuggestionService } from './project-suggestion-service';

const resolveChatTargetMock = vi.hoisted(() => vi.fn());
vi.mock('../model-resolver', () => ({ resolveChatTarget: resolveChatTargetMock }));

function makeAssistant(db: DatabaseInstance) {
  return createAssistantRepository(db).create({
    name: 'A',
    emoji: null,
    color: null,
    systemPrompt: '',
    temperature: 1,
    topP: 1,
    maxTokens: null,
    modelId: null,
    knowledgeBaseIds: [],
    enabledTools: [],
    retrieveAlways: false,
    isBuiltin: true,
    sortOrder: 0,
  });
}

function fakeTarget(reply: string, captured?: Array<unknown>) {
  return {
    model: { modelId: 'm1' },
    provider: {
      async *chatStream(options: { messages?: unknown[] }) {
        if (captured) captured.push(options.messages);
        yield { delta: reply };
      },
    },
  };
}

describe('v7.43 项目归类建议服务', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    db = createDatabase(':memory:');
    resolveChatTargetMock.mockReset();
  });

  it('existing 建议：只读上下文且不发送项目约定 / 工作目录 / 知识库内容', async () => {
    const assistant = makeAssistant(db);
    const project = createProjectRepository(db).create({
      name: '论文项目',
      description: '毕业设计',
      instructions: 'SECRET_INSTRUCTIONS',
      workingDirectory: '/SECRET_WORKDIR',
      knowledgeBaseIds: ['SECRET_KB'],
    });
    const conversation = createConversationRepository(db).create({
      assistantId: assistant.id,
      title: '论文修改',
      kind: 'work',
    });
    createMessageRepository(db).add({
      conversationId: conversation.id,
      role: 'user',
      content: '帮我润色论文第三章',
      status: 'completed',
    });
    const captured: Array<unknown> = [];
    resolveChatTargetMock.mockReturnValue(
      fakeTarget(
        JSON.stringify({
          decision: 'existing',
          projectId: project.id,
          confidence: 0.85,
          reason: '论文主题匹配',
        }),
        captured,
      ),
    );
    const service = createProjectSuggestionService({ db } as never);
    const suggestion = await service.suggestForConversation(conversation.id);
    expect(suggestion).toEqual({
      decision: 'existing',
      projectId: project.id,
      projectName: '论文项目',
      confidence: 0.85,
      reason: '论文主题匹配',
    });
    const sent = JSON.stringify(captured);
    expect(sent).not.toContain('SECRET_INSTRUCTIONS');
    expect(sent).not.toContain('SECRET_WORKDIR');
    expect(sent).not.toContain('SECRET_KB');
    expect(sent).toContain('帮我润色论文第三章');
  });

  it('new 草稿建议：返回草稿，不写项目 / 会话', async () => {
    const assistant = makeAssistant(db);
    const conversation = createConversationRepository(db).create({
      assistantId: assistant.id,
      title: '播客选题会',
      kind: 'work',
    });
    resolveChatTargetMock.mockReturnValue(
      fakeTarget(
        JSON.stringify({
          decision: 'new',
          name: '播客项目',
          emoji: '🎙️',
          description: '播客策划',
          confidence: 0.7,
          reason: '没有匹配的现有项目',
        }),
      ),
    );
    const service = createProjectSuggestionService({ db } as never);
    const suggestion = await service.suggestForConversation(conversation.id);
    expect(suggestion).toEqual({
      decision: 'new',
      draft: { name: '播客项目', emoji: '🎙️', description: '播客策划' },
      confidence: 0.7,
      reason: '没有匹配的现有项目',
    });
    expect(createProjectRepository(db).listAll()).toEqual([]);
    expect(createConversationRepository(db).findById(conversation.id)?.projectId).toBeNull();
  });

  it('资格校验：不存在 404；私聊 / 已归档 / 已归属 422；不调用模型', async () => {
    const assistant = makeAssistant(db);
    const projects = createProjectRepository(db);
    const conversations = createConversationRepository(db);
    const p1 = projects.create({ name: 'P1' });
    const pet = conversations.create({ assistantId: assistant.id, kind: 'pet' });
    const archived = conversations.create({
      assistantId: assistant.id,
      title: '归档',
      kind: 'work',
      archivedAt: '2026-12-01T00:00:00.000Z',
    });
    const grouped = conversations.create({
      assistantId: assistant.id,
      title: '已归属',
      kind: 'work',
      projectId: p1.id,
    });
    const service = createProjectSuggestionService({ db } as never);
    await expect(service.suggestForConversation('ghost')).rejects.toMatchObject({ status: 404 });
    for (const conversation of [pet, archived, grouped]) {
      await expect(service.suggestForConversation(conversation.id)).rejects.toMatchObject({
        status: 422,
        details: { code: 'PROJECT_SUGGESTION_NOT_ELIGIBLE' },
      });
    }
    expect(resolveChatTargetMock).not.toHaveBeenCalled();
  });

  it('内容不足直接返回 none，不调用模型', async () => {
    const assistant = makeAssistant(db);
    const conversation = createConversationRepository(db).create({
      assistantId: assistant.id,
      title: '',
      kind: 'work',
    });
    const service = createProjectSuggestionService({ db } as never);
    const suggestion = await service.suggestForConversation(conversation.id);
    expect(suggestion.decision).toBe('none');
    expect(resolveChatTargetMock).not.toHaveBeenCalled();
  });

  it('模型不可用 / 输出非法：统一 503 PROJECT_SUGGESTION_UNAVAILABLE', async () => {
    const assistant = makeAssistant(db);
    const conversation = createConversationRepository(db).create({
      assistantId: assistant.id,
      title: '有内容',
      kind: 'work',
    });
    const service = createProjectSuggestionService({ db } as never);

    resolveChatTargetMock.mockImplementationOnce(() => {
      throw new Error('no model');
    });
    await expect(service.suggestForConversation(conversation.id)).rejects.toMatchObject({
      status: 503,
      details: { code: 'PROJECT_SUGGESTION_UNAVAILABLE' },
    });

    resolveChatTargetMock.mockReturnValueOnce(fakeTarget('not-json'));
    const invalid = service.suggestForConversation(conversation.id);
    await expect(invalid).rejects.toBeInstanceOf(ApiError);
    resolveChatTargetMock.mockReturnValueOnce(fakeTarget('not-json'));
    await expect(service.suggestForConversation(conversation.id)).rejects.toMatchObject({
      status: 503,
      details: { code: 'PROJECT_SUGGESTION_UNAVAILABLE' },
    });
  });
});
