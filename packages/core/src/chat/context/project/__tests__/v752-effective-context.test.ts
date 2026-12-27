import { describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  createKnowledgeRepository,
  createProjectRepository,
  createSettingsRepository,
} from '@wbfm/database';
import {
  resolveConversationChatContext,
  resolveProjectContext,
} from '../project-context';

describe('v7.52 有效语境：全局默认层与三态', () => {
  it('助手空数组默认 inherit 纳入全局；selected 为自身 ∪ 全局；显式 none 仅保留项目', () => {
    const inherited = resolveProjectContext({
      assistant: { knowledgeBaseIds: [] },
      globalDefaultKnowledgeBaseIds: ['kb-g', 'kb-gone', 'kb-g'],
      existingKnowledgeBaseIds: new Set(['kb-g']),
    });
    expect(inherited.knowledgeBaseIds).toEqual(['kb-g']);
    expect(inherited.knowledgeBaseSources).toEqual({ 'kb-g': 'global' });
    expect(inherited.assistantKnowledgeScope).toBe('inherit');

    const selected = resolveProjectContext({
      assistant: { knowledgeBaseIds: ['kb-a', 'kb-shared'] },
      project: {
        name: 'P',
        instructions: '',
        knowledgeBaseIds: ['kb-p'],
        workingDirectory: null,
      },
      globalDefaultKnowledgeBaseIds: ['kb-g', 'kb-shared'],
      existingKnowledgeBaseIds: new Set(['kb-a', 'kb-shared', 'kb-g', 'kb-p']),
    });
    expect(selected.knowledgeBaseIds).toEqual(['kb-p', 'kb-a', 'kb-shared', 'kb-g']);
    // 来源优先级：project > assistant > global
    expect(selected.knowledgeBaseSources).toEqual({
      'kb-p': 'project',
      'kb-a': 'assistant',
      'kb-shared': 'assistant',
      'kb-g': 'global',
    });

    const explicitNone = resolveProjectContext({
      assistant: { knowledgeBaseIds: ['kb-a'] },
      assistantKnowledgeScope: 'none',
      project: {
        name: 'P',
        instructions: '',
        knowledgeBaseIds: ['kb-p'],
        workingDirectory: null,
      },
      globalDefaultKnowledgeBaseIds: ['kb-g'],
      existingKnowledgeBaseIds: new Set(['kb-a', 'kb-p', 'kb-g']),
    });
    expect(explicitNone.knowledgeBaseIds).toEqual(['kb-p']);
    expect(explicitNone.assistantKnowledgeScope).toBe('none');
  });

  it('私聊窄语境：知识库/来源/项目字段为空且语境开关全关', () => {
    const pet = resolveProjectContext({
      conversationKind: 'pet',
      assistant: { knowledgeBaseIds: ['kb-a'], retrieveAlways: true },
      project: { name: 'P', instructions: '约定', knowledgeBaseIds: ['kb-p'], workingDirectory: '/w' },
      globalDefaultKnowledgeBaseIds: ['kb-g'],
    });
    expect(pet).toEqual({
      knowledgeBaseIds: [],
      knowledgeBaseSources: {},
      instructions: '',
      workingDirectory: null,
      projectName: null,
      knowledgeEnabled: false,
      memoryEnabled: false,
      projectContextEnabled: false,
      petToolsOnly: true,
      assistantKnowledgeScope: 'none',
      projectKnowledgeScope: 'none',
    });
  });

  it('会话有效语境：未分组纳入全局默认并过滤缺失；项目附加；私聊零知识库', () => {
    const db = createDatabase(':memory:');
    const kbs = createKnowledgeRepository(db);
    const kbG = kbs.create({ name: '全局默认库', chunkSize: 500, chunkOverlap: 80 });
    const kbP = kbs.create({ name: '项目库', chunkSize: 500, chunkOverlap: 80 });
    createSettingsRepository(db).setJson('app-settings', {
      globalDefaultKnowledgeBaseIds: [kbG.id, 'kb-gone'],
    });
    const project = createProjectRepository(db).create({
      name: '项目',
      knowledgeBaseIds: [kbP.id],
    });
    const assistant = createAssistantRepository(db).create({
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
      retrieveAlways: true,
      isBuiltin: true,
      sortOrder: 0,
    });
    const conversations = createConversationRepository(db);
    const ungrouped = conversations.create({ assistantId: assistant.id });
    const grouped = conversations.create({ assistantId: assistant.id, projectId: project.id });
    const pet = conversations.create({ assistantId: assistant.id, kind: 'pet' });

    const emptyAssistant = { knowledgeBaseIds: [] };
    const ungroupedContext = resolveConversationChatContext({ db }, ungrouped, emptyAssistant);
    expect(ungroupedContext.knowledgeBaseIds).toEqual([kbG.id]);
    expect(ungroupedContext.knowledgeBaseSources).toEqual({ [kbG.id]: 'global' });
    expect(ungroupedContext.projectContextEnabled).toBe(false);
    expect(ungroupedContext.projectName).toBeNull();

    const groupedContext = resolveConversationChatContext({ db }, grouped, emptyAssistant);
    expect(groupedContext.knowledgeBaseIds).toEqual([kbP.id, kbG.id]);
    expect(groupedContext.knowledgeBaseSources).toEqual({
      [kbP.id]: 'project',
      [kbG.id]: 'global',
    });

    const petContext = resolveConversationChatContext({ db }, pet, { knowledgeBaseIds: [kbG.id] });
    expect(petContext.knowledgeBaseIds).toEqual([]);
    expect(petContext.petToolsOnly).toBe(true);
    expect(petContext.memoryEnabled).toBe(false);
    db.close();
  });
});
