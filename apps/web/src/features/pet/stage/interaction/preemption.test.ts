import { describe, expect, it, vi } from 'vitest';
import {
  interactionPreemptReason,
  isVoiceActive,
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
