import { describe, expect, it } from 'vitest';
import {
  resolveEffectiveChatContext,
  resolveKnowledgeScopeMode,
  resolveProjectDefaultAssistantId,
} from './index';

describe('v7.52 有效语境纯解析器', () => {
  it('作用域模式：显式优先；空数组按 emptyMode 映射（助手 inherit / 项目 none）', () => {
    expect(resolveKnowledgeScopeMode([], undefined, 'inherit')).toBe('inherit');
    expect(resolveKnowledgeScopeMode(['kb'], undefined, 'inherit')).toBe('selected');
    expect(resolveKnowledgeScopeMode([], undefined, 'none')).toBe('none');
    expect(resolveKnowledgeScopeMode(['kb'], 'none', 'inherit')).toBe('none');
    expect(resolveKnowledgeScopeMode([], 'inherit', 'none')).toBe('inherit');
  });

  it('工作会话并集：项目优先 → 助手 → 全局默认，去重、过滤缺失并标记来源', () => {
    const resolved = resolveEffectiveChatContext({
      conversationKind: 'work',
      assistant: { knowledgeBaseIds: ['kb-a', 'kb-shared', 'kb-gone'] },
      project: {
        name: ' 项目 A ',
        instructions: '  使用中文  ',
        knowledgeBaseIds: ['kb-p', 'kb-shared', 'kb-p'],
        workingDirectory: '  /work/a  ',
      },
      globalDefaultKnowledgeBaseIds: ['kb-g', 'kb-shared'],
      existingKnowledgeBaseIds: new Set(['kb-p', 'kb-a', 'kb-shared', 'kb-g']),
    });
    expect(resolved.knowledgeBaseIds).toEqual(['kb-p', 'kb-shared', 'kb-a', 'kb-g']);
    expect(resolved.knowledgeBaseSources).toEqual({
      'kb-p': 'project',
      'kb-shared': 'project',
      'kb-a': 'assistant',
      'kb-g': 'global',
    });
    expect(resolved.instructions).toBe('使用中文');
    expect(resolved.workingDirectory).toBe('/work/a');
    expect(resolved.projectName).toBe('项目 A');
    expect(resolved.knowledgeEnabled).toBe(true);
    expect(resolved.memoryEnabled).toBe(true);
    expect(resolved.projectContextEnabled).toBe(true);
    expect(resolved.petToolsOnly).toBe(false);
    expect(resolved.assistantKnowledgeScope).toBe('selected');
    expect(resolved.projectKnowledgeScope).toBe('selected');
  });

  it('助手空数组默认 inherit：仅全局默认；显式 none：助手与全局都不贡献但项目仍附加', () => {
    const inherited = resolveEffectiveChatContext({
      assistant: { knowledgeBaseIds: [] },
      globalDefaultKnowledgeBaseIds: ['kb-g', 'missing'],
      existingKnowledgeBaseIds: new Set(['kb-g']),
    });
    expect(inherited.knowledgeBaseIds).toEqual(['kb-g']);
    expect(inherited.knowledgeBaseSources).toEqual({ 'kb-g': 'global' });
    expect(inherited.assistantKnowledgeScope).toBe('inherit');

    const explicitlyNone = resolveEffectiveChatContext({
      assistant: { knowledgeBaseIds: [] },
      assistantKnowledgeScope: 'none',
      project: {
        name: 'P',
        instructions: '',
        knowledgeBaseIds: ['kb-p'],
        workingDirectory: null,
      },
      globalDefaultKnowledgeBaseIds: ['kb-g'],
      existingKnowledgeBaseIds: new Set(['kb-p', 'kb-g']),
    });
    expect(explicitlyNone.knowledgeBaseIds).toEqual(['kb-p']);
    expect(explicitlyNone.assistantKnowledgeScope).toBe('none');
  });

  it('私聊窄语境：忽略助手/项目/全局，全部关闭', () => {
    const pet = resolveEffectiveChatContext({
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

  it('默认助手唯一解析：存在且可用才采用，否则回退当前助手', () => {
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
    expect(
      resolveProjectDefaultAssistantId({
        project: null,
        assistantExists: () => true,
        fallbackAssistantId: 'a-current',
      }),
    ).toBe('a-current');
  });
});
