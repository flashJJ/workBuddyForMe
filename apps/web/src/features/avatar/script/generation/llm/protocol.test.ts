import { afterEach, describe, expect, it } from 'vitest';
import { registerGuestCards, resetGuestCards } from '../../../vrm/props/scene/guest-cards';
import { createScriptPrimitives } from '../../validation/registry';
import { buildScriptGenerationPrompt } from './protocol';

describe('v6.13 M3：生成提示词由注册表派生', () => {
  afterEach(() => resetGuestCards());

  it('可用原语整段来自目录，客串角色卡与模型自动出现', () => {
    registerGuestCards([{ id: 'neighbor', model: 'vrm:builtin:feibi', name: '邻居' }]);
    const { system } = buildScriptGenerationPrompt({
      primitives: createScriptPrimitives(),
      trigger: 'touch::head::tap',
    });

    expect(system).toContain('可用原语（由注册表自动生成');
    expect(system).toContain('neighbor(vrm:builtin:feibi/邻居)');
    expect(system).toContain('guest 可用模型: vrm:builtin:xuetuan');
    expect(system).toContain('scene 场景组: scene.desk-work');
    // cue 形状用占位符，不再手写具体原语 id
    expect(system).toContain('{"kind":"motion","motion":"<motion id>"}');
    expect(system).not.toContain('"motion.wave"}');
    expect(system).not.toContain('"behavior.chin-rest"}');
  });
});
