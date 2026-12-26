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

describe('v7.47 批量项目建议服务', () => {
  let db: DatabaseInstance;

  beforeEach(() => {
    db = createDatabase(':memory:');
    resolveChatTargetMock.mockReset();
  });

  it('只读分析未归档未分组工作会话：裁剪上下文、排除项目约定 / 工作目录 / 知识库、不写归属', async () => {
    const assistant = makeAssistant(db);
    const project = createProjectRepository(db).create({
      name: '论文项目',
      description: '毕业设计',
      instructions: 'SECRET_INSTRUCTIONS',
      workingDirectory: '/SECRET_WORKDIR',
      knowledgeBaseIds: ['SECRET_KB'],
    });
    createProjectRepository(db).create({
      name: '归档项目',
      archivedAt: '2026-01-01T00:00:00.000Z',
    });
    const conversations = createConversationRepository(db);
    const messages = createMessageRepository(db);
    const c1 = conversations.create({ assistantId: assistant.id, title: '论文修改', kind: 'work' });
    const c2 = conversations.create({ assistantId: assistant.id, title: '播客选题', kind: 'work' });
    const grouped = conversations.create({
      assistantId: assistant.id,
      title: '已归属',
      kind: 'work',
      projectId: project.id,
    });
    const archived = conversations.create({
      assistantId: assistant.id,
      title: '已归档',
      kind: 'work',
      archivedAt: '2026-12-01T00:00:00.000Z',
    });
    conversations.create({ assistantId: assistant.id, title: '私聊', kind: 'pet' });
    messages.add({
      conversationId: c1.id,
      role: 'user',
      content: '帮我润色论文第三章',
      status: 'completed',
    });
    messages.add({
      conversationId: c2.id,
      role: 'user',
      content: '帮我做一个播客选题',
      status: 'completed',
    });
    messages.add({
      conversationId: grouped.id,
      role: 'user',
      content: 'SECRET_GROUPED_MESSAGE',
      status: 'completed',
    });
    messages.add({
      conversationId: archived.id,
      role: 'user',
      content: 'SECRET_ARCHIVED_MESSAGE',
      status: 'completed',
    });
    const captured: Array<unknown> = [];
    resolveChatTargetMock.mockReturnValue(
      fakeTarget(
        JSON.stringify({
          suggestions: [
            {
              conversationId: c1.id,
              decision: 'existing',
              projectId: project.id,
              confidence: 0.85,
              reason: '论文主题一致',
            },
            {
              conversationId: c2.id,
              decision: 'new',
              name: '播客项目',
              emoji: '🎙️',
              description: '播客策划',
              confidence: 0.72,
              reason: '没有匹配的现有项目',
            },
          ],
        }),
        captured,
      ),
    );

    const service = createProjectSuggestionService({ db } as never);
    const result = await service.suggestForUngroupedConversations();

    expect(result.items).toHaveLength(2);
    const byId = new Map(result.items.map((item) => [item.conversationId, item]));
    expect(byId.get(c1.id)?.suggestion).toMatchObject({
      decision: 'existing',
      projectId: project.id,
      projectName: '论文项目',
    });
    expect(byId.get(c2.id)?.suggestion).toMatchObject({
      decision: 'new',
      draft: { name: '播客项目', emoji: '🎙️', description: '播客策划' },
    });
    expect(byId.has(grouped.id)).toBe(false);
    expect(byId.has(archived.id)).toBe(false);

    const sent = JSON.stringify(captured[0]);
    expect(sent).not.toContain('SECRET_INSTRUCTIONS');
    expect(sent).not.toContain('SECRET_WORKDIR');
    expect(sent).not.toContain('SECRET_KB');
    expect(sent).not.toContain('SECRET_GROUPED_MESSAGE');
    expect(sent).not.toContain('SECRET_ARCHIVED_MESSAGE');
    expect(sent).not.toContain('归档项目');

    expect(conversations.findById(c1.id)?.projectId).toBeNull();
    expect(conversations.findById(c2.id)?.projectId).toBeNull();
    expect(createProjectRepository(db).listAll()).toHaveLength(2);
  });

  it('无会话返回空清单；内容不足直接 none 且都不调用模型', async () => {
    const assistant = makeAssistant(db);
    const service = createProjectSuggestionService({ db } as never);
    await expect(service.suggestForUngroupedConversations()).resolves.toEqual({ items: [] });
    expect(resolveChatTargetMock).not.toHaveBeenCalled();

    const conversation = createConversationRepository(db).create({
      assistantId: assistant.id,
      title: '',
      kind: 'work',
    });
    const result = await service.suggestForUngroupedConversations();
    expect(result.items).toEqual([
      {
        conversationId: conversation.id,
        title: '',
        suggestion: { decision: 'none', confidence: 0, reason: '会话内容不足，无法给出可靠建议' },
      },
    ]);
    expect(resolveChatTargetMock).not.toHaveBeenCalled();
  });

  it('模型遗漏条目补 none；模型失败 / 非法输出 / 目标解析失败统一 503', async () => {
    const assistant = makeAssistant(db);
    createConversationRepository(db).create({
      assistantId: assistant.id,
      title: '有内容会话',
      kind: 'work',
    });
    const service = createProjectSuggestionService({ db } as never);

    resolveChatTargetMock.mockReturnValueOnce(fakeTarget('{"suggestions":[]}'));
    const partial = await service.suggestForUngroupedConversations();
    expect(partial.items[0]?.suggestion).toMatchObject({
      decision: 'none',
      reason: '模型未返回有效建议',
    });

    resolveChatTargetMock.mockImplementationOnce(() => {
      throw new Error('no model');
    });
    await expect(service.suggestForUngroupedConversations()).rejects.toMatchObject({
      status: 503,
      details: { code: 'PROJECT_SUGGESTION_UNAVAILABLE' },
    });

    resolveChatTargetMock.mockReturnValueOnce(fakeTarget('not-json'));
    await expect(service.suggestForUngroupedConversations()).rejects.toBeInstanceOf(ApiError);
    resolveChatTargetMock.mockReturnValueOnce(fakeTarget('not-json'));
    await expect(service.suggestForUngroupedConversations()).rejects.toMatchObject({
      status: 503,
      details: { code: 'PROJECT_SUGGESTION_UNAVAILABLE' },
    });

    resolveChatTargetMock.mockReset();
    resolveChatTargetMock.mockReturnValueOnce(fakeTarget('{"suggestions":[]}'));
    expect(createConversationRepository(db).query({ kind: 'work', projectId: null })).toHaveLength(
      1,
    );
  });
});
