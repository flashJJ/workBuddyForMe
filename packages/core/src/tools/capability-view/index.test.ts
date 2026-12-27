import { describe, expect, it } from 'vitest';
import type { Assistant } from '@wbfm/shared/types';
import type { ServiceDeps } from '../../services/base/deps';
import type { Tool } from '../types';
import { memoryTools } from '../memory/memory-tools';
import { PET_PERFORM_TOOLS } from '../pet/perform-tools';
import { createToolRuntime } from '../tool-runtime';
import { DESKTOP_BUILTIN_TOOLS } from '../../agents/protocol/executor-adapter';
import {
  CHAT_MEMORY_TOOLS,
  CHAT_PET_TOOLS,
  COLLAB_DESKTOP_SCOPE_TOOLS,
  TASK_COMPUTER_BUILTIN_TOOLS,
  assistantCapabilityOf,
  compileSessionCapabilityView,
} from './index';

const SHA256_RE = /^[0-9a-f]{64}$/;

/** 含展示层字段的完整助手视图（证明展示字段不进能力视图与指纹） */
function assistant(overrides: Record<string, unknown> = {}) {
  return {
    id: 'asst-1',
    name: '助手甲',
    enabledTools: ['current_time', 'fetch_webpage'],
    memoryEnabled: true,
    knowledgeBaseIds: ['kb-1'],
    skillNames: ['skill-a'],
    emoji: '🙂',
    color: '#123456',
    systemPrompt: '绝密提示词-SECRET-PROMPT',
    temperature: 0.7,
    topP: 1,
    maxTokens: null,
    modelId: 'model-a',
    fallbackModelId: null,
    plannerModelId: null,
    executorModelId: null,
    reviewerModelId: null,
    retrieveAlways: true,
    expressionEnabled: true,
    personalityFrankness: 0.5,
    personalityTsundere: 0.5,
    personalityShy: 0.5,
    personalityTolerance: 0.5,
    cardId: 'card-1',
    stagePlan: null,
    ...overrides,
  };
}

const FLOW_TOOL: Tool = {
  name: 'flow:wf-pub',
  description: '已发布流程',
  parameters: { type: 'object' },
  permission: 'read',
  async run() {
    return { ok: true, output: 'done', summary: 'done' };
  },
};

describe('会话能力视图 M1 golden', () => {
  it('chat：单聊基线（显式 + 流程 + read_fetched + 记忆/工作区 + pet + desktop_observe）', () => {
    const view = compileSessionCapabilityView({
      session: 'chat',
      assistant: assistantCapabilityOf(assistant()),
      runtime: { flowTools: [FLOW_TOOL.name], memoryWorkspace: true, pet: true },
    });
    expect(view.allowedTools).toEqual([
      'current_time',
      'fetch_webpage',
      'knowledge_search',
      'flow:wf-pub',
      'read_fetched',
      'story_recall',
      ...CHAT_MEMORY_TOOLS,
      ...CHAT_PET_TOOLS,
      'desktop_observe',
    ]);
    expect(view.allowedTools.length).toBe(new Set(view.allowedTools).size);
    expect(view.entries.find((e) => e.name === 'current_time')).toEqual({
      name: 'current_time',
      origin: 'assistant',
      reason: 'assistant:enabledTools',
    });
    expect(view.entries.find((e) => e.name === 'read_fetched')?.origin).toBe('implicit');
    expect(view.sourceFingerprint).toMatch(SHA256_RE);
  });

  it('chat：空白名单旧边界仅保留记忆助手的 story_recall，不注入流程/工作区/桌宠', () => {
    const memoryOnly = compileSessionCapabilityView({
      session: 'chat',
      assistant: assistantCapabilityOf(assistant({ enabledTools: [] })),
      runtime: { flowTools: [FLOW_TOOL.name], memoryWorkspace: true, pet: true },
    });
    expect(memoryOnly.allowedTools).toEqual(['story_recall']);
    const plain = compileSessionCapabilityView({
      session: 'chat',
      assistant: assistantCapabilityOf(assistant({ enabledTools: [], memoryEnabled: false })),
      runtime: { flowTools: [FLOW_TOOL.name], memoryWorkspace: true, pet: true },
    });
    expect(plain.allowedTools).toEqual([]);
  });

  it('chat：includeFlows=false（轻量回合）不下发已发布流程工具', () => {
    const view = compileSessionCapabilityView({
      session: 'chat',
      assistant: assistantCapabilityOf(assistant({ enabledTools: ['current_time'], memoryEnabled: false })),
      includeFlows: false,
      runtime: { flowTools: [FLOW_TOOL.name] },
    });
    expect(view.allowedTools).toEqual(['current_time', 'knowledge_search']);
  });

  it('chat：不可解析的显式工具被过滤（与 resolveTool 同源）', () => {
    const view = compileSessionCapabilityView({
      session: 'chat',
      assistant: assistantCapabilityOf(
        assistant({ enabledTools: ['current_time', 'ghost_tool'], memoryEnabled: false }),
      ),
      isResolvable: (name) => name === 'current_time',
    });
    expect(view.allowedTools).toEqual(['current_time']);
  });

  it('runtime.buildTools 与能力视图同源（keys 与 allowedTools 完全一致）', () => {
    const runtime = createToolRuntime({
      flowToolLister: () => [FLOW_TOOL],
    } as unknown as ServiceDeps);
    const full = assistant({ enabledTools: ['current_time', 'fetch_webpage'] }) as unknown as Assistant;
    const built = runtime.buildToolsView(full, true);
    expect([...built.map.keys()]).toEqual(built.view.allowedTools);
    expect([...runtime.buildTools(full, true).keys()]).toEqual(built.view.allowedTools);
    const lean = runtime.buildToolsView(full, true, { includeFlows: false });
    expect(lean.view.allowedTools).not.toContain('flow:wf-pub');
    expect(lean.view.allowedTools).toContain('read_fetched');
    const noTools = runtime.buildToolsView(full, false);
    expect(noTools.view.allowedTools).toEqual([]);
    expect(noTools.map.size).toBe(0);
  });

  it('助手关闭工具后下一轮重新编译：视图与工具映射不再下发该工具', () => {
    const runtime = createToolRuntime({} as ServiceDeps);
    const before = runtime.buildToolsView(
      assistant({ enabledTools: ['current_time', 'fetch_webpage'], memoryEnabled: false }) as unknown as Assistant,
      true,
    );
    expect(before.view.allowedTools).toEqual(['current_time', 'fetch_webpage', 'knowledge_search', 'read_fetched']);
    const after = runtime.buildToolsView(
      assistant({ enabledTools: ['current_time'], memoryEnabled: false }) as unknown as Assistant,
      true,
    );
    expect(after.view.allowedTools).toEqual(['current_time', 'knowledge_search']);
    expect(after.map.has('fetch_webpage')).toBe(false);
    expect(after.map.has('read_fetched')).toBe(false);
    expect(after.view.sourceFingerprint).not.toBe(before.view.sourceFingerprint);
  });

  it('task：助手白名单 ∪ 内置桌面能力（去重保序，与旧基线一致）', () => {
    const view = compileSessionCapabilityView({
      session: 'task',
      assistant: assistantCapabilityOf(
        assistant({ enabledTools: ['knowledge_search', 'screen_snapshot'] }),
      ),
    });
    expect(view.allowedTools).toEqual(['knowledge_search', ...TASK_COMPUTER_BUILTIN_TOOLS]);
    expect(view.allowedTools.length).toBe(new Set(view.allowedTools).size);
    expect(view.entries.find((e) => e.name === 'mouse_click')).toEqual({
      name: 'mouse_click',
      origin: 'session',
      reason: 'task:computer_builtin',
    });
    expect(view.entries.find((e) => e.name === 'screen_snapshot')?.origin).toBe('assistant');
  });

  it('task：无助手时仍含内置桌面能力，空白名单助手按基线补齐桌面能力', () => {
    const noAssistant = compileSessionCapabilityView({ session: 'task' });
    expect(noAssistant.allowedTools).toEqual([...TASK_COMPUTER_BUILTIN_TOOLS]);
    const emptyWhitelist = compileSessionCapabilityView({
      session: 'task',
      assistant: assistantCapabilityOf(assistant({ enabledTools: [] })),
    });
    expect(emptyWhitelist.allowedTools).toEqual([...TASK_COMPUTER_BUILTIN_TOOLS]);
  });

  it('meeting：只使用会议上下文显式授权的只读工具，不继承助手白名单', () => {
    const view = compileSessionCapabilityView({
      session: 'meeting',
      assistant: assistantCapabilityOf(assistant()),
      sessionTools: [
        { name: 'story_recall', reason: 'meeting:story_recall' },
        { name: 'knowledge_search', reason: 'meeting:knowledge' },
      ],
    });
    expect(view.allowedTools).toEqual(['story_recall', 'knowledge_search']);
    expect(view.allowedTools).not.toContain('mouse_click');
    expect(view.allowedTools).not.toContain('current_time');
    expect(compileSessionCapabilityView({ session: 'meeting' }).allowedTools).toEqual([]);
  });

  it('collab：提供父快照时强制 child ⊆ parent 并记录越权工具', () => {
    const parent = compileSessionCapabilityView({
      session: 'task',
      assistant: assistantCapabilityOf(assistant({ enabledTools: ['knowledge_search'] })),
    });
    const child = compileSessionCapabilityView({
      session: 'collab',
      parentAllowedTools: parent.allowedTools,
      sessionTools: [
        { name: 'knowledge_search', reason: 'collab:scope' },
        { name: 'mouse_click', reason: 'collab:scope' },
        { name: 'browser_click', reason: 'collab:scope' },
        { name: 'mcp:srv:write', reason: 'collab:scope' },
      ],
    });
    expect(child.allowedTools).toEqual(['knowledge_search', 'mouse_click', 'browser_click']);
    expect(child.deniedTools).toEqual(['mcp:srv:write']);

    // 父快照没有 knowledge_search 时，子任务不得靠 scope 自增
    const strictParent = compileSessionCapabilityView({
      session: 'task',
      assistant: assistantCapabilityOf(assistant({ enabledTools: [] })),
    });
    const strictChild = compileSessionCapabilityView({
      session: 'collab',
      parentAllowedTools: strictParent.allowedTools,
      sessionTools: [
        { name: 'knowledge_search', reason: 'collab:scope' },
        { name: 'window_list', reason: 'collab:scope' },
      ],
    });
    expect(strictChild.allowedTools).toEqual(['window_list']);
    expect(strictChild.deniedTools).toEqual(['knowledge_search']);
  });

  it('collab：无父快照时保持既有 scope 展开基线', () => {
    const view = compileSessionCapabilityView({
      session: 'collab',
      sessionTools: [
        { name: 'knowledge_search', reason: 'collab:scope' },
        { name: 'custom.tool', reason: 'collab:scope' },
      ],
    });
    expect(view.allowedTools).toEqual(['knowledge_search', 'custom.tool']);
    expect(view.deniedTools).toEqual([]);
  });
});

describe('会话能力视图：常量与运行时工具清单漂移守卫', () => {
  it('记忆/桌宠/协作桌面清单与真实工具数组顺序一致', () => {
    expect(memoryTools.map((tool) => tool.name)).toEqual([...CHAT_MEMORY_TOOLS]);
    expect(PET_PERFORM_TOOLS.map((tool) => tool.name)).toEqual([...CHAT_PET_TOOLS]);
    expect([...DESKTOP_BUILTIN_TOOLS]).toEqual([...COLLAB_DESKTOP_SCOPE_TOOLS]);
  });
});
