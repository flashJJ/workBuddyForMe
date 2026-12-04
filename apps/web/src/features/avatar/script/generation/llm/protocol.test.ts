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
    // v6.16 M3：导演目录由注册表派生（镜头/曲目/缩放区间）
    expect(system).toContain('director 镜头: wide, medium, close, over-shoulder, follow');
    expect(system).toContain('director 曲目: bgm:theme-warm');
    expect(system).toContain('"tempo":"calm|normal|lively"');
    expect(system).toContain('"to":0.8..1.4');
    expect(system).toContain('bgm:theme-calm');
    expect(system).not.toContain('"preset":"wide|medium|close|over-shoulder|follow"');
    // cue 形状用占位符，不再手写具体原语 id
    expect(system).toContain('{"kind":"motion","motion":"<motion id>"}');
    expect(system).not.toContain('"motion.wave"}');
    expect(system).not.toContain('"behavior.chin-rest"}');
  });
});
