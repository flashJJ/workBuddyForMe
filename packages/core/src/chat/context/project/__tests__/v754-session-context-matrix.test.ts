import { describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  createKnowledgeRepository,
  createProjectRepository,
  createSettingsRepository,
} from '@wbfm/database';
import { SESSION_CONTEXT_MATRIX } from '@wbfm/shared/context-matrix';
import {
  assistantCapabilityOf,
  buildRuntimeEffectiveCapability,
  compileSessionCapabilityView,
} from '../../../../tools';
import { resolveConversationChatContext } from '../project-context';

describe('v7.54 同一配置 × 会话类型矩阵（work / pet / meeting / collab）', () => {
  it('work 并集 + 项目约定背景 + 记忆；pet 窄语境（按矩阵断言）', () => {
    const db = createDatabase(':memory:');
    try {
      const kbs = createKnowledgeRepository(db);
      const kbGlobal = kbs.create({ name: '全局默认库', chunkSize: 500, chunkOverlap: 80 });
      const kbAssistant = kbs.create({ name: '助手库', chunkSize: 500, chunkOverlap: 80 });
      const kbProject = kbs.create({ name: '项目库', chunkSize: 500, chunkOverlap: 80 });
      createSettingsRepository(db).setJson('app-settings', {
        globalDefaultKnowledgeBaseIds: [kbGlobal.id],
      });
      const project = createProjectRepository(db).create({
        name: '合同项目',
        instructions: '回答先给结论',
        workingDirectory: 'D:\\work\\contract',
        knowledgeBaseIds: [kbProject.id],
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
        knowledgeBaseIds: [kbAssistant.id],
        enabledTools: ['current_time'],
        retrieveAlways: false,
        isBuiltin: false,
        sortOrder: 0,
      });
      const conversations = createConversationRepository(db);
      const work = conversations.create({ assistantId: assistant.id, projectId: project.id });
      const pet = conversations.create({ assistantId: assistant.id, kind: 'pet' });

      const workMatrix = SESSION_CONTEXT_MATRIX.work;
      expect(workMatrix.knowledge).toBe('union');
      const workContext = resolveConversationChatContext({ db }, work, assistant);
      expect(workContext.knowledgeBaseIds).toEqual([kbProject.id, kbAssistant.id, kbGlobal.id]);
      expect(workContext.knowledgeBaseSources).toEqual({
        [kbProject.id]: 'project',
        [kbAssistant.id]: 'assistant',
        [kbGlobal.id]: 'global',
      });
      expect(workContext.projectContextEnabled).toBe(
        workMatrix.projectContext === 'inject-background',
      );
      expect(workContext.instructions).toBe('回答先给结论');
      expect(workContext.workingDirectory).toBe('D:\\work\\contract');
      expect(workContext.memoryEnabled).toBe(workMatrix.memory === 'assistant-flag');
      expect(workContext.knowledgeEnabled).toBe(true);
      expect(workContext.petToolsOnly).toBe(false);

      const petMatrix = SESSION_CONTEXT_MATRIX.pet;
      expect(petMatrix.knowledge).toBe('none');
      const petContext = resolveConversationChatContext({ db }, pet, assistant);
      expect(petContext.knowledgeBaseIds).toEqual([]);
      expect(petContext.projectContextEnabled).toBe(false);
      expect(petContext.memoryEnabled).toBe(false);
      expect(petContext.knowledgeEnabled).toBe(false);
      expect(petContext.petToolsOnly).toBe(true);
    } finally {
      db.close();
    }
  });

  it('meeting：能力视图只认会议会话工具，忽略助手/全局/项目能力与知识库', () => {
    const assistant = assistantCapabilityOf({
      id: 'a1',
      enabledTools: ['knowledge_search', 'current_time'],
      memoryEnabled: true,
      knowledgeBaseIds: ['kb-a'],
      skillNames: ['skill-a'],
    });
    const view = compileSessionCapabilityView({
      session: 'meeting',
      assistant,
      globalDefaults: {
        knowledgeBaseIds: ['kb-g'],
        toolNames: ['web_search'],
        skillNames: ['skill-a'],
      },
      enabledSkillNames: ['skill-a'],
      knownSkillNames: ['skill-a'],
      skillTools: { 'skill-a': ['current_time'] },
      effectiveKnowledgeBaseIds: ['kb-p', 'kb-a', 'kb-g'],
      sessionTools: [{ name: 'knowledge_search', reason: 'meeting:grant' }],
    });
    expect(SESSION_CONTEXT_MATRIX.meeting.tools).toBe('meeting-session');
    expect(view.allowedTools).toEqual(['knowledge_search']);
    expect(view.effectiveCapability.knowledgeBases.available).toEqual([]);
    expect(view.effectiveCapability.skills.available).toEqual([]);
    expect(view.effectiveCapability.tools.mode).toBe('none');
  });

  it('task 父快照派生 knowledge_search（有效库）且 collab 子工具受父快照约束', () => {
    const db = createDatabase(':memory:');
    try {
      const kbs = createKnowledgeRepository(db);
      const kbProject = kbs.create({ name: '项目库', chunkSize: 500, chunkOverlap: 80 });
      createSettingsRepository(db).setJson('app-settings', {});
      const assistant = assistantCapabilityOf({
        id: 'a1',
        enabledTools: ['current_time'],
        memoryEnabled: false,
        knowledgeBaseIds: [],
      });
      const effective = buildRuntimeEffectiveCapability({ db }, assistant, {
        session: 'task',
        effectiveKnowledgeBaseIds: [kbProject.id],
      });
      const parent = compileSessionCapabilityView({
        session: 'task',
        assistant,
        effectiveCapability: effective,
      });
      expect(SESSION_CONTEXT_MATRIX.task.tools).toBe('frozen-effective-capability');
      expect(parent.allowedTools).toContain('knowledge_search');
      expect(parent.allowedTools).toContain('current_time');
      expect(effective.tools.derived).toContain('knowledge_search');

      const child = compileSessionCapabilityView({
        session: 'collab',
        sessionTools: [
          { name: 'knowledge_search', reason: 'collab:scope' },
          { name: 'web_search', reason: 'collab:scope' },
        ],
        parentAllowedTools: parent.allowedTools,
      });
      expect(SESSION_CONTEXT_MATRIX.collab.tools).toBe('parent-subset');
      expect(child.allowedTools).toEqual(['knowledge_search']);
      expect(child.deniedTools).toEqual(['web_search']);
    } finally {
      db.close();
    }
  });
});
