import { describe, expect, it } from 'vitest';
import {
  describeCapabilityReason,
  resolveEffectiveCapabilityView,
  type EffectiveCapabilityInput,
} from './index';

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

describe('v7.53 knowledge_search 统一派生与边界', () => {
  it('助手勾选列表不含 knowledge_search 但有效知识库非空时派生可用', () => {
    const view = resolveEffectiveCapabilityView(
      baseInput({
        assistant: { enabledTools: ['current_time'], skillNames: [], knowledgeBaseIds: ['kb-project'] },
        effectiveKnowledgeBaseIds: ['kb-project'],
        knowledgeBaseSources: { 'kb-project': 'project' },
      }),
    );
    expect(view.tools.available).toEqual(['current_time', 'knowledge_search']);
    expect(view.tools.derived).toEqual(['knowledge_search']);
  });

  it('纯对话（工具作用域 none）不派生；有效知识库非空时记录 assistant_disabled 原因', () => {
    const view = resolveEffectiveCapabilityView(
      baseInput({
        assistant: { enabledTools: [], skillNames: [], knowledgeBaseIds: ['kb-1'] },
      }),
    );
    expect(view.tools.mode).toBe('none');
    expect(view.tools.available).toEqual([]);
    expect(view.tools.derived).toEqual([]);
    expect(view.tools.items.find((item) => item.id === 'knowledge_search')).toMatchObject({
      available: false,
      reasonCode: 'assistant_disabled',
    });
  });

  it('显式开启 knowledge_search 但无有效知识库被拦 knowledge_empty', () => {
    const view = resolveEffectiveCapabilityView(
      baseInput({
        assistant: {
          enabledTools: ['knowledge_search', 'current_time'],
          skillNames: [],
          knowledgeBaseIds: [],
        },
        effectiveKnowledgeBaseIds: [],
        toolCandidates: [
          { name: 'knowledge_search', available: true },
          { name: 'current_time', available: true },
        ],
      }),
    );
    expect(view.tools.available).toEqual(['current_time']);
    expect(view.tools.items.find((item) => item.id === 'knowledge_search')).toMatchObject({
      available: false,
      reasonCode: 'knowledge_empty',
    });
  });

  it('会议/私聊不派生 knowledge_search', () => {
    for (const session of ['meeting', 'pet'] as const) {
      const view = resolveEffectiveCapabilityView(
        baseInput({
          assistant: { enabledTools: ['current_time'], skillNames: [], knowledgeBaseIds: ['kb-1'] },
          session,
        }),
      );
      expect(view.tools.available).not.toContain('knowledge_search');
      expect(view.tools.derived).toEqual([]);
    }
  });
});

describe('v7.53 fingerprintMaterial 与原因文案', () => {
  it('全局默认/知识库/技能变化反映到 fingerprintMaterial；原因文案稳定可读', () => {
    const before = resolveEffectiveCapabilityView(baseInput());
    const after = resolveEffectiveCapabilityView(
      baseInput({
        globalDefaults: {
          knowledgeBaseIds: [],
          skillNames: ['weekly-report'],
          toolNames: ['current_time'],
          mcpServerNames: [],
        },
        effectiveKnowledgeBaseIds: ['kb-1', 'kb-global'],
        assistantKnowledgeScope: 'selected',
      }),
    );
    expect(after.fingerprintMaterial.effectiveKnowledgeBases).toEqual(['kb-1', 'kb-global']);
    expect(after.fingerprintMaterial.knowledgeScope).toBe('selected');
    expect(after.fingerprintMaterial.effectiveSkills).toEqual(['weekly-report']);
    expect(before.fingerprintMaterial.effectiveTools).toEqual(['current_time', 'knowledge_search']);
    expect(after.fingerprintMaterial.blockedTools).toEqual([]);
    expect(describeCapabilityReason('mcp_disconnected')).toBe('MCP 服务器断开');
    expect(describeCapabilityReason('knowledge_empty')).toBe('无有效知识库');
  });
});
