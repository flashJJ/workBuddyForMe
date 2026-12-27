import { describe, expect, it } from 'vitest';
import {
  resolveCapabilityScopeMode,
  resolveEffectiveCapabilityView,
  resolveEffectiveSkillScope,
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

describe('v7.53 能力作用域三态兼容映射', () => {
  it('技能空数组=inherit，工具空数组=none（纯对话），知识库空数组=inherit', () => {
    const view = resolveEffectiveCapabilityView(
      baseInput({
        assistant: { enabledTools: [], skillNames: [], knowledgeBaseIds: [] },
        effectiveKnowledgeBaseIds: [],
      }),
    );
    expect(view.skills.mode).toBe('inherit');
    expect(view.skills.available).toEqual(['weekly-report', 'meeting-notes']);
    expect(view.tools.mode).toBe('none');
    expect(view.tools.available).toEqual([]);
    expect(view.knowledgeBases.mode).toBe('inherit');
    expect(view.knowledgeBases.available).toEqual([]);
  });

  it('resolveCapabilityScopeMode：显式优先、非空 selected、空按 emptyMode', () => {
    expect(resolveCapabilityScopeMode([], undefined, 'inherit')).toBe('inherit');
    expect(resolveCapabilityScopeMode([], undefined, 'none')).toBe('none');
    expect(resolveCapabilityScopeMode(['a'], undefined, 'none')).toBe('selected');
    expect(resolveCapabilityScopeMode(['a'], 'none', 'none')).toBe('none');
    expect(resolveCapabilityScopeMode(['a'], 'inherit', 'none')).toBe('inherit');
  });
});

describe('v7.53 技能作用域：全局默认 × 三态 × 项目收紧', () => {
  it('inherit 使用全局默认技能集合；未全局启用的默认技能被拦为 global_not_enabled', () => {
    const view = resolveEffectiveCapabilityView(
      baseInput({
        globalDefaults: { skillNames: ['weekly-report', 'ghost-skill'] },
      }),
    );
    expect(view.skills.available).toEqual(['weekly-report']);
    const ghost = view.skills.items.find((item) => item.id === 'ghost-skill');
    expect(ghost).toMatchObject({
      available: false,
      reasonCode: 'global_not_enabled',
      sources: ['global'],
    });
  });

  it('全局默认技能集合为空时 inherit=全部全局已启用技能（保持 v2.4 行为）', () => {
    expect(resolveEffectiveSkillScope(baseInput()).available).toEqual([
      'weekly-report',
      'meeting-notes',
    ]);
  });

  it('selected 只保留助手勾选；全局默认中未选中的技能标注 assistant_not_selected', () => {
    const view = resolveEffectiveCapabilityView(
      baseInput({
        assistant: { enabledTools: ['current_time'], skillNames: ['weekly-report'], knowledgeBaseIds: ['kb-1'] },
        globalDefaults: { skillNames: ['weekly-report', 'meeting-notes'] },
      }),
    );
    expect(view.skills.mode).toBe('selected');
    expect(view.skills.available).toEqual(['weekly-report']);
    expect(view.skills.items.find((item) => item.id === 'meeting-notes')).toMatchObject({
      available: false,
      reasonCode: 'assistant_not_selected',
      sources: ['global'],
    });
  });

  it('显式 none 关闭技能并逐项记录 assistant_disabled', () => {
    const view = resolveEffectiveCapabilityView(
      baseInput({
        assistantScopes: { skills: 'none' },
        globalDefaults: { skillNames: ['weekly-report'] },
      }),
    );
    expect(view.skills.mode).toBe('none');
    expect(view.skills.available).toEqual([]);
    expect(view.skills.items.every((item) => item.reasonCode === 'assistant_disabled')).toBe(true);
  });

  it('项目只能收紧技能：项目白名单排除技能且不能授予助手未选/全局未启用技能', () => {
    const view = resolveEffectiveCapabilityView(
      baseInput({
        assistant: {
          enabledTools: ['current_time'],
          skillNames: ['weekly-report', 'ghost-skill'],
          knowledgeBaseIds: ['kb-1'],
        },
        projectScope: { allowedSkills: ['weekly-report', 'ghost-skill', 'extra-skill'] },
      }),
    );
    expect(view.skills.available).toEqual(['weekly-report']);
    expect(view.skills.items.find((item) => item.id === 'ghost-skill')?.reasonCode).toBe(
      'global_not_enabled',
    );
    expect(view.skills.items.some((item) => item.id === 'extra-skill')).toBe(false);

    const excluded = resolveEffectiveCapabilityView(
      baseInput({
        assistantScopes: { skills: 'inherit' },
        projectScope: { allowedSkills: ['weekly-report'] },
      }),
    );
    expect(excluded.skills.available).toEqual(['weekly-report']);
    expect(excluded.skills.items.find((item) => item.id === 'meeting-notes')?.reasonCode).toBe(
      'project_excluded',
    );
  });
});
