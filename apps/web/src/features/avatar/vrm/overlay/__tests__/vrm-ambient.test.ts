import { describe, expect, it, vi } from 'vitest';
import { VrmAmbient, canScheduleAmbient, type AmbientContext } from '../vrm-ambient';

const idle: AmbientContext = {
  sleeping: false, away: false, speaking: false,
  scriptBusy: false, gestureBusy: false, interactionBusy: false,
};

describe('canScheduleAmbient', () => {
  it('只有完全空闲才允许随机动作', () => {
    expect(canScheduleAmbient(idle)).toBe(true);
    for (const key of ['sleeping', 'away', 'speaking', 'scriptBusy', 'gestureBusy', 'interactionBusy'] as const) {
      expect(canScheduleAmbient({ ...idle, [key]: true })).toBe(false);
    }
    expect(canScheduleAmbient({ ...idle, listening: true })).toBe(false);
  });
});

describe('VrmAmbient', () => {
  it('说话期间到点不触发，恢复空闲后重新排期而不补发', () => {
    const blink = vi.fn();
    const gesture = vi.fn();
    const ambient = new VrmAmbient(blink, gesture, () => 0);
    ambient.tick(0, idle);
    ambient.tick(7000, { ...idle, speaking: true });
    ambient.tick(30_000, { ...idle, speaking: true });
    expect(blink).not.toHaveBeenCalled();
    expect(gesture).not.toHaveBeenCalled();
    ambient.tick(30_100, idle);
    ambient.tick(36_200, idle);
    expect(blink).toHaveBeenCalledTimes(1);
    expect(gesture).not.toHaveBeenCalled();
    expect(ambient.debug.actions).toBe(1);
    expect(ambient.debug.lastAction?.at).toBe(36_200);
    expect(ambient.debug.lastAction?.kind).toBeTruthy();
  });

  it('每次 blocked 都推进代际，旧排期不能在恢复后补触发', () => {
    const ambient = new VrmAmbient(vi.fn(), vi.fn(), () => 0.5);
    ambient.tick(0, idle);
    const epoch = ambient.epoch;
    ambient.tick(100, { ...idle, listening: true });
    expect(ambient.epoch).toBe(epoch + 1);
    ambient.tick(200, idle);
    expect(ambient.epoch).toBe(epoch + 1);
    ambient.tick(50_000, idle);
    expect(ambient.epoch).toBe(epoch + 1);
  });

  it('剧本/交互/背对/睡眠会取消待触发排期，reset 增加代际', () => {
    const ambient = new VrmAmbient(vi.fn(), vi.fn(), () => 0.99);
    ambient.tick(0, idle);
    const before = ambient.epoch;
    ambient.tick(1000, { ...idle, scriptBusy: true });
    expect(ambient.epoch).toBe(before + 1);
    ambient.reset();
    expect(ambient.epoch).toBe(before + 2);
    ambient.tick(2000, idle);
    ambient.tick(9000, idle);
    // random=0.99 落在 glanceRight；首个 6–12s 排期不触发，第二次 8–20s 才触发。
    expect(ambient.epoch).toBe(before + 2);
  });
});
