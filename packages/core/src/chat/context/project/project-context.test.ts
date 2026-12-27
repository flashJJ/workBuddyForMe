import { describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createConversationRepository,
  createDatabase,
  createKnowledgeRepository,
  createProjectRepository,
} from '@wbfm/database';
import type { Assistant } from '@wbfm/shared/types';
import { buildSystemPrompt } from '../prompt';
import {
  applyProjectKnowledgeBases,
  buildProjectPromptBlock,
  PROJECT_INSTRUCTIONS_MAX,
  resolveConversationProjectContext,
  resolveProjectContext,
  resolveProjectDefaultAssistantId,
} from './project-context';

describe('v7.40 / v7.52 项目上下文纯函数', () => {
  it('有效知识库：项目在前、助手在后，去重并过滤不存在的库，输出来源与作用域模式', () => {
    const context = resolveProjectContext({
      assistant: { knowledgeBaseIds: ['kb-a', 'kb-shared', 'kb-gone'], retrieveAlways: true },
      project: {
        name: ' 项目 A ',
        instructions: '  使用中文回答  ',
        knowledgeBaseIds: ['kb-p', 'kb-shared', 'kb-p'],
        workingDirectory: '  /work/demo  ',
      },
      existingKnowledgeBaseIds: new Set(['kb-p', 'kb-a', 'kb-shared']),
    });
    expect(context).toEqual({
      knowledgeBaseIds: ['kb-p', 'kb-shared', 'kb-a'],
      knowledgeBaseSources: { 'kb-p': 'project', 'kb-shared': 'project', 'kb-a': 'assistant' },
      instructions: '使用中文回答',
      workingDirectory: '/work/demo',
      projectName: '项目 A',
      knowledgeEnabled: true,
      memoryEnabled: true,
      projectContextEnabled: true,
      petToolsOnly: false,
      assistantKnowledgeScope: 'selected',
      projectKnowledgeScope: 'selected',
    });
  });

  it('指令超长按 2000 截断；无项目返回助手知识库与空项目字段', () => {
    const long = resolveProjectContext({
      assistant: { knowledgeBaseIds: ['kb-a', 'kb-a'], retrieveAlways: false },
      project: {
        name: 'P',
        instructions: 'x'.repeat(PROJECT_INSTRUCTIONS_MAX + 50),
        knowledgeBaseIds: [],
        workingDirectory: null,
      },
    });
    expect(long.instructions).toHaveLength(PROJECT_INSTRUCTIONS_MAX);
    expect(long.knowledgeBaseIds).toEqual(['kb-a']);

    const none = resolveProjectContext({
      assistant: { knowledgeBaseIds: ['kb-a'], retrieveAlways: false },
    });
    expect(none).toEqual({
      knowledgeBaseIds: ['kb-a'],
      knowledgeBaseSources: { 'kb-a': 'assistant' },
      instructions: '',
      workingDirectory: null,
      projectName: null,
      knowledgeEnabled: true,
      memoryEnabled: true,
      projectContextEnabled: false,
      petToolsOnly: false,
      assistantKnowledgeScope: 'selected',
      projectKnowledgeScope: 'none',
    });
  });

  it('项目约定块：空指令/空目录返回 null，注入文案含不授权边界', () => {
    expect(buildProjectPromptBlock(null)).toBeNull();
    expect(
      buildProjectPromptBlock({ projectName: 'P', instructions: '  ', workingDirectory: null }),
    ).toBeNull();
    expect(
      buildProjectPromptBlock({ projectName: 'P', instructions: '  ', workingDirectory: '  ' }),
    ).toBeNull();
    const block = buildProjectPromptBlock({
      projectName: 'P',
      instructions: '先看 docs',
      workingDirectory: null,
    })!;
    expect(block).toContain('【项目约定】');
    expect(block).toContain('项目：P');
    expect(block).toContain('不授予任何权限');
    expect(block).toContain('先看 docs');
  });

  it('v7.42 项目工作目录：仅绑定目录无约定也注入，并声明不授予文件访问权限', () => {
    const dirOnly = buildProjectPromptBlock({
      projectName: 'P',
      instructions: '',
      workingDirectory: 'D:\\work\\demo',
    })!;
    expect(dirOnly).toContain('项目工作目录');
    expect(dirOnly).toContain('D:\\work\\demo');
    expect(dirOnly).toContain('不授予文件访问权限');
    expect(dirOnly).toContain('仍需按工具权限与审批确认');
    expect(dirOnly).not.toContain('先看 docs');

    const both = buildProjectPromptBlock({
      projectName: 'P',
      instructions: '先看 docs',
      workingDirectory: '/work/demo',
    })!;
    expect(both).toContain('/work/demo');
    expect(both).toContain('先看 docs');
    expect(both).toContain('不授予任何权限');
  });

  it('派生有效助手不改原对象；默认助手失效时回退', () => {
    const assistant = { knowledgeBaseIds: ['kb-a'] };
    expect(applyProjectKnowledgeBases(assistant, null)).toBe(assistant);
    const context = resolveProjectContext({
      assistant: { knowledgeBaseIds: ['kb-p', 'kb-a'] },
      project: { name: 'P', instructions: '', knowledgeBaseIds: ['kb-p'], workingDirectory: null },
      existingKnowledgeBaseIds: new Set(['kb-p', 'kb-a']),
    });
    const derived = applyProjectKnowledgeBases(assistant, context);
    expect(derived).not.toBe(assistant);
    expect(derived.knowledgeBaseIds).toEqual(['kb-p', 'kb-a']);
    expect(assistant.knowledgeBaseIds).toEqual(['kb-a']);
    expect(
      resolveProjectDefaultAssistantId({
        project: { defaultAssistantId: 'a-default' },
        assistantExists: (id) => id === 'a-default',
        fallbackAssistantId: 'a-current',
      }),
    ).toBe('a-default');
    expect(
      resolveProjectDefaultAssistantId({
        project: { defaultAssistantId: 'deleted' },
        assistantExists: () => false,
        fallbackAssistantId: 'a-current',
      }),
    ).toBe('a-current');
  });

  it('从会话解析项目上下文：仅工作会话且有归属项目生效，私聊与未分组返回 null', () => {
    const db = createDatabase(':memory:');
    const assistant = createAssistantRepository(db).create({
      name: 'A',
      emoji: null,
      color: null,
      systemPrompt: '',
      temperature: 1,
      topP: 1,
      maxTokens: null,
      modelId: null,
      knowledgeBaseIds: ['kb-a', 'kb-missing'],
      enabledTools: [],
      retrieveAlways: true,
      isBuiltin: true,
      sortOrder: 0,
    });
    const kbs = createKnowledgeRepository(db);
    const kb = kbs.create({ name: 'kb', chunkSize: 500, chunkOverlap: 80 });
    const kbA = kbs.create({ name: '助手库', chunkSize: 500, chunkOverlap: 80 });
    const kbP = kbs.create({ name: '项目库', chunkSize: 500, chunkOverlap: 80 });
    const project = createProjectRepository(db).create({
      name: '项目',
      instructions: '按项目规范回答',
      knowledgeBaseIds: [kbP.id, kb.id],
      workingDirectory: '/work/demo',
    });
    const conversations = createConversationRepository(db);
    const work = conversations.create({ assistantId: assistant.id, projectId: project.id });
    const ungrouped = conversations.create({ assistantId: assistant.id });
    const pet = conversations.create({ assistantId: assistant.id, kind: 'pet' });

    const scopedAssistant = { ...assistant, knowledgeBaseIds: [kbA.id, 'kb-missing'] };
    const context = resolveConversationProjectContext({ db }, work, scopedAssistant);
    expect(context).toEqual({
      knowledgeBaseIds: [kbP.id, kb.id, kbA.id],
      knowledgeBaseSources: { [kbP.id]: 'project', [kb.id]: 'project', [kbA.id]: 'assistant' },
      instructions: '按项目规范回答',
      workingDirectory: '/work/demo',
      projectName: '项目',
      knowledgeEnabled: true,
      memoryEnabled: true,
      projectContextEnabled: true,
      petToolsOnly: false,
      assistantKnowledgeScope: 'selected',
      projectKnowledgeScope: 'selected',
    });
    expect(resolveConversationProjectContext({ db }, ungrouped, scopedAssistant)).toBeNull();
    expect(resolveConversationProjectContext({ db }, pet, scopedAssistant)).toBeNull();
    db.close();
  });

  it('项目约定注入 system prompt 且位于全局追加之后', () => {
    const assistant = {
      systemPrompt: '你是助手',
      expressionEnabled: false,
    } as unknown as Assistant;
    const block = buildProjectPromptBlock({
      projectName: 'P',
      instructions: '先看 docs',
      workingDirectory: null,
    })!;
    const prompt = buildSystemPrompt(assistant, null, null, null, null, null, {
      globalAppendPrompt: '全局规则',
      projectBlock: block,
    });
    expect(prompt).toContain('【全局追加】\n全局规则');
    expect(prompt).toContain('【项目约定】');
    expect(prompt.indexOf('【全局追加】')).toBeLessThan(prompt.indexOf('【项目约定】'));
  });
});
