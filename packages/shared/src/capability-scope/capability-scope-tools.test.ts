import { describe, expect, it } from 'vitest';
import { resolveEffectiveCapabilityView, type EffectiveCapabilityInput } from './index';

const baseInput = (overrides: Partial<EffectiveCapabilityInput> = {}): EffectiveCapabilityInput => ({
  assistant: {
    enabledTools: ['current_time'],
    skillNames: [],
    knowledgeBaseIds: ['kb-1'],
  },
  enabledSkillNames: ['weekly-report', 'meeting-notes'],
  globalDefaults: {
    knowledgeBaseIds: [],
    skillNames: [],
    toolNames: [],
    mcpServerNames: [],
  },
  effectiveKnowledgeBaseIds: ['kb-1'],
  knowledgeBaseSources: { 'kb-1': 'assistant' },
  session: 'chat',
  ...overrides,
});

describe('v7.53 工具/MCP 作用域与原因码', () => {
  it('selected 工具按候选清单输出原因：不可解析 / MCP 断开 / 策略 / 模型不支持', () => {
    const toolCandidates = [
      { name: 'current_time', available: true },
      { name: 'web_search', available: true },
      { name: 'knowledge_search', available: true },
    ];
    const view = resolveEffectiveCapabilityView(
      baseInput({
        assistant: {
          enabledTools: ['current_time', 'web_search', 'ghost_tool', 'mcp:remote:run'],
          skillNames: [],
          knowledgeBaseIds: ['kb-1'],
        },
        toolCandidates,
        mcpServerStatus: { remote: { available: false, reasonCode: 'mcp_disconnected' } },
        policyLimitedTools: ['web_search'],
      }),
    );
    expect(view.tools.mode).toBe('selected');
    expect(view.tools.available).toEqual(['current_time', 'knowledge_search']);
    expect(view.tools.items.find((item) => item.id === 'ghost_tool')?.reasonCode).toBe(
      'tool_unresolvable',
    );
    expect(view.tools.items.find((item) => item.id === 'mcp:remote:run')?.reasonCode).toBe(
      'mcp_disconnected',
    );
    expect(view.tools.items.find((item) => item.id === 'web_search')?.reasonCode).toBe(
      'policy_limited',
    );

    const noTools = resolveEffectiveCapabilityView(
      baseInput({
        assistant: { enabledTools: ['current_time'], skillNames: [], knowledgeBaseIds: ['kb-1'] },
        toolCandidates,
        supportsTools: false,
      }),
    );
    expect(noTools.tools.available).toEqual([]);
    expect(noTools.tools.items.every((item) => item.reasonCode === 'model_no_tools')).toBe(true);
  });

  it('inherit 工具/MCP：展开全局默认工具与默认 MCP 服务器工具；断开的默认服务器给占位原因', () => {
    const view = resolveEffectiveCapabilityView(
      baseInput({
        assistant: { enabledTools: [], skillNames: [], knowledgeBaseIds: ['kb-1'] },
        assistantScopes: { tools: 'inherit' },
        globalDefaults: {
          toolNames: ['current_time'],
          mcpServerNames: ['local', 'remote'],
        },
        toolCandidates: [
          { name: 'current_time', available: true },
          { name: 'knowledge_search', available: true },
          { name: 'mcp:local:read_file', available: true, mcpServer: 'local' },
        ],
        mcpServerStatus: {
          local: { available: true, tools: ['mcp:local:read_file'] },
          remote: { available: false, reasonCode: 'mcp_disconnected' },
        },
      }),
    );
    expect(view.tools.mode).toBe('inherit');
    expect(view.tools.available).toEqual(['current_time', 'mcp:local:read_file', 'knowledge_search']);
    expect(view.tools.items.find((item) => item.id === 'mcp:remote')).toMatchObject({
      available: false,
      reasonCode: 'mcp_disconnected',
      sources: ['global'],
    });
  });

  it('selected 模式下列出全局默认中未被助手选中的工具（assistant_not_selected）', () => {
    const view = resolveEffectiveCapabilityView(
      baseInput({
        globalDefaults: { toolNames: ['current_time', 'web_search'] },
      }),
    );
    expect(view.tools.available).toEqual(['current_time', 'knowledge_search']);
    expect(view.tools.items.find((item) => item.id === 'web_search')).toMatchObject({
      available: false,
      reasonCode: 'assistant_not_selected',
      sources: ['global'],
    });
  });

  it('项目收紧专属工具：排除项标记 project_excluded，且不能授予助手未选工具', () => {
    const view = resolveEffectiveCapabilityView(
      baseInput({
        assistant: { enabledTools: ['current_time', 'web_search'], skillNames: [], knowledgeBaseIds: ['kb-1'] },
        toolCandidates: [
          { name: 'current_time', available: true },
          { name: 'web_search', available: true },
          { name: 'knowledge_search', available: true },
          { name: 'mouse_click', available: true },
        ],
        projectScope: { allowedTools: ['current_time', 'mouse_click'] },
      }),
    );
    expect(view.tools.available).toEqual(['current_time']);
    expect(view.tools.items.find((item) => item.id === 'web_search')?.reasonCode).toBe(
      'project_excluded',
    );
    expect(view.tools.items.find((item) => item.id === 'knowledge_search')?.reasonCode).toBe(
      'project_excluded',
    );
    expect(view.tools.items.some((item) => item.id === 'mouse_click')).toBe(false);
  });

  it('技能预绑定工具并入白名单；knowledge_search 由有效知识库派生', () => {
    const withSkill = resolveEffectiveCapabilityView(
      baseInput({
        assistant: { enabledTools: ['current_time'], skillNames: ['weekly-report'], knowledgeBaseIds: ['kb-1'] },
        skillTools: { 'weekly-report': ['todo_write'] },
        toolCandidates: [
          { name: 'current_time', available: true },
          { name: 'todo_write', available: true },
          { name: 'knowledge_search', available: true },
        ],
      }),
    );
    expect(withSkill.tools.available).toEqual(['current_time', 'todo_write', 'knowledge_search']);
    expect(withSkill.tools.derived).toEqual(['knowledge_search']);
    expect(withSkill.tools.items.find((item) => item.id === 'todo_write')?.sources).toEqual(['skill']);
    expect(withSkill.tools.items.find((item) => item.id === 'knowledge_search')?.sources).toEqual([
      'derived',
    ]);
  });
});
