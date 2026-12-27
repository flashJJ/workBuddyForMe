import { describe, expect, it } from 'vitest';
import { assistantCapabilityOf } from '../../model';
import { compileSessionCapabilityView, emptySessionCapabilityView } from '../../compile';
describe('v7.53 指纹 v2 变化矩阵', () => {
  const baseAssistant = {
    id: 'asst-1',
    name: '助手甲',
    enabledTools: ['current_time', 'fetch_webpage'],
    memoryEnabled: true,
    knowledgeBaseIds: ['kb-1'],
    skillNames: ['weekly-report'],
    modelId: 'model-a',
    fallbackModelIds: ['model-b'],
    emoji: '🙂',
    color: '#123456',
    systemPrompt: 'SECRET-PROMPT',
    temperature: 0.7,
    cardId: 'card-1',
  };
  const baseInput = (overrides: Record<string, unknown> = {}) => ({
    session: 'chat' as const,
    assistant: assistantCapabilityOf(baseAssistant),
    enabledSkillNames: ['weekly-report', 'meeting-notes'],
    ...overrides,
  });

  it('加全局默认/换模型/换备用链/加技能/改项目收紧/切会话类型 → 指纹变化', () => {
    const base = compileSessionCapabilityView(baseInput());
    const globalTool = compileSessionCapabilityView(
      baseInput({ globalDefaults: { toolNames: ['web_search'] } }),
    );
    expect(globalTool.sourceFingerprint).not.toBe(base.sourceFingerprint);
    const model = compileSessionCapabilityView(
      baseInput({ assistant: assistantCapabilityOf({ ...baseAssistant, modelId: 'model-z' }) }),
    );
    expect(model.sourceFingerprint).not.toBe(base.sourceFingerprint);
    const fallback = compileSessionCapabilityView(
      baseInput({
        assistant: assistantCapabilityOf({ ...baseAssistant, fallbackModelIds: ['model-c'] }),
      }),
    );
    expect(fallback.sourceFingerprint).not.toBe(base.sourceFingerprint);
    const skill = compileSessionCapabilityView(
      baseInput({
        assistant: assistantCapabilityOf({ ...baseAssistant, skillNames: ['meeting-notes'] }),
      }),
    );
    expect(skill.sourceFingerprint).not.toBe(base.sourceFingerprint);
    const tightened = compileSessionCapabilityView(
      baseInput({ projectScope: { allowedTools: ['current_time'] } }),
    );
    expect(tightened.sourceFingerprint).not.toBe(base.sourceFingerprint);
    const session = compileSessionCapabilityView({ ...baseInput(), session: 'task' });
    expect(session.sourceFingerprint).not.toBe(base.sourceFingerprint);
  });

  it('只改展示层（角色卡/声线/外观/提示词）→ 指纹与允许工具不变', () => {
    const before = compileSessionCapabilityView(baseInput());
    const displayed = {
      ...baseAssistant,
      name: '换装助手',
      emoji: '🎭',
      color: '#abcdef',
      systemPrompt: 'SECRET-PROMPT-2',
      cardId: 'card-2',
      temperature: 1.3,
    };
    const after = compileSessionCapabilityView(
      baseInput({ assistant: assistantCapabilityOf(displayed) }),
    );
    expect(after.allowedTools).toEqual(before.allowedTools);
    expect(after.sourceFingerprint).toBe(before.sourceFingerprint);
  });

  it('空视图指纹稳定且模型不支持工具与空视图不同', () => {
    const empty = emptySessionCapabilityView('chat');
    expect(empty.sourceFingerprint).toMatch(/^[0-9a-f]{64}$/);
    const noTools = compileSessionCapabilityView({
      session: 'chat',
      assistant: assistantCapabilityOf(baseAssistant),
      supportsTools: false,
    });
    expect(noTools.allowedTools).toEqual([]);
    expect(noTools.sourceFingerprint).not.toBe(empty.sourceFingerprint);
  });
});
