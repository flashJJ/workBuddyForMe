import { describe, expect, it, vi } from 'vitest';
import {
  applyPetPreempt,
  availabilityPreemptSource,
  interactionPreemptReason,
  isVoiceActive,
  petPreemptPolicy,
  preemptPetDrag,
  type InteractionPreemptState,
} from './preemption';

const idle: InteractionPreemptState = {
  voiceActive: false, sleeping: false, quiet: false, dnd: false,
};

describe('U2-1 interaction preemption transitions', () => {
  it('首次挂载不突然取消；语音开始、入睡、quiet、dnd 首次进入各触发一次', () => {
    expect(interactionPreemptReason(null, idle)).toBeNull();
    expect(interactionPreemptReason(idle, idle)).toBeNull();
    expect(interactionPreemptReason(idle, { ...idle, voiceActive: true })).toBe('voice');
    expect(interactionPreemptReason(idle, { ...idle, sleeping: true })).toBe('sleep');
    expect(interactionPreemptReason(idle, { ...idle, quiet: true })).toBe('sleep');
    expect(interactionPreemptReason(idle, { ...idle, dnd: true })).toBe('sleep');
  });

  it('重复渲染、语音状态内部变化和恢复不重复取消；恢复后再次进入可取消', () => {
    const talking = { ...idle, voiceActive: true };
    expect(interactionPreemptReason(talking, talking)).toBeNull();
    expect(interactionPreemptReason(talking, { ...talking, voiceActive: true })).toBeNull();
    expect(interactionPreemptReason(talking, idle)).toBeNull();
    expect(interactionPreemptReason(idle, { ...idle, voiceActive: true })).toBe('voice');

    const sleeping = { ...idle, sleeping: true };
    expect(interactionPreemptReason(sleeping, sleeping)).toBeNull();
    expect(interactionPreemptReason(sleeping, idle)).toBeNull();
  });

  it('跨源取消表统一映射脚本/directive/互动/重逢，恢复只回 idle-only', () => {
    expect(petPreemptPolicy('voice')).toMatchObject({
      script: 'voice', directive: 'cancelled', cancelInteraction: true, cancelReunion: true, restore: 'idle-only',
    });
    expect(petPreemptPolicy('drag')).toMatchObject({
      script: 'drag', directive: 'cancelled', cancelInteraction: true, cancelReunion: true, restore: 'idle-only',
    });
    const availability: Array<['sleeping' | 'quiet' | 'dnd', 'sleeping' | 'quiet' | 'dnd', string]> = [
      ['sleeping', 'sleeping', '她正在睡觉'],
      ['quiet', 'quiet', '安静模式开启'],
      ['dnd', 'dnd', '勿扰时段'],
    ];
    for (const [source, reason, detail] of availability) {
      expect(petPreemptPolicy(source)).toMatchObject({
        script: 'sleep', directive: reason, directiveDetail: detail,
        cancelInteraction: true, cancelReunion: true, restore: 'idle-only',
      });
    }

    const handlers = {
      script: vi.fn(), directive: vi.fn(), interaction: vi.fn(), reunion: vi.fn(),
    };
    applyPetPreempt('quiet', handlers);
    expect(handlers.script).toHaveBeenCalledWith('sleep');
    expect(handlers.directive).toHaveBeenCalledWith('quiet', '安静模式开启');
    expect(handlers.interaction).toHaveBeenCalledTimes(1);
    expect(handlers.reunion).toHaveBeenCalledTimes(1);

    const failed = {
      script: () => { throw new Error('script offline'); },
      directive: () => Promise.reject(new Error('directive offline')),
      interaction: vi.fn(),
      reunion: vi.fn(),
    };
    expect(() => applyPetPreempt('voice', failed as never)).not.toThrow();
    expect(failed.interaction).toHaveBeenCalledTimes(1);
    expect(failed.reunion).toHaveBeenCalledTimes(1);
  });

  it('availability 取消原因按 quiet > sleeping > dnd 收敛，无活跃状态回退边沿来源', () => {
    expect(availabilityPreemptSource('sleep', { sleeping: false, quiet: false, dnd: false }))
      .toBe('sleeping');
    expect(availabilityPreemptSource('dnd', { sleeping: true, quiet: false, dnd: true }))
      .toBe('sleeping');
    expect(availabilityPreemptSource('dnd', { sleeping: true, quiet: true, dnd: true }))
      .toBe('quiet');
    expect(availabilityPreemptSource('quiet', { sleeping: false, quiet: true, dnd: false }))
      .toBe('quiet');
  });

  it('不同顺序抢占与恢复只对进入沿触发，恢复不自动回放', () => {
    const states: InteractionPreemptState[] = [
      idle,
      { ...idle, voiceActive: true },
      idle,
      { ...idle, sleeping: true },
      { ...idle, sleeping: true, voiceActive: true },
      idle,
      { ...idle, dnd: true },
      { ...idle, dnd: true, quiet: true },
      idle,
    ];
    const reasons = states.slice(1).map((state, index) =>
      interactionPreemptReason(states[index]!, state));
    expect(reasons).toEqual(['voice', null, 'sleep', 'voice', null, 'sleep', 'sleep', null]);
  });

  it('voiceState 只有 idle 视为未占用；拖拽同时取消剧本和全部 directive，失败不抛出', async () => {
    expect(isVoiceActive('idle')).toBe(false);
    for (const state of ['listening', 'thinking', 'speaking'] as const) {
      expect(isVoiceActive(state)).toBe(true);
    }
    const cancelScript = vi.fn();
    const cancelDirective = vi.fn(async () => true);
    preemptPetDrag(cancelScript, cancelDirective);
    expect(cancelScript).toHaveBeenCalledWith('drag');
    expect(cancelDirective).toHaveBeenCalledTimes(1);

    await expect(preemptPetDrag(
      cancelScript,
      async () => { throw new Error('offline'); },
    )).toBeUndefined();
    expect(() => preemptPetDrag(cancelScript, () => {
      throw new Error('missing old preload method');
    })).not.toThrow();
  });
});
