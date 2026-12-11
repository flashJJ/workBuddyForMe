import { describe, expect, it } from 'vitest';
import { shortestAngleDelta, TurnState } from './turn';

function settle(state: TurnState, steps = 240): void {
  for (let i = 0; i < steps; i += 1) state.update(1 / 30);
}

function angleDistance(a: number, b: number): number {
  return Math.abs(shortestAngleDelta(a, b));
}

describe('TurnState（连续朝向与显式 away）', () => {
  it('保留 0/π 背对 API，但 away 不再由 yaw 阈值推断', () => {
    const state = new TurnState();
    state.setTargetYaw(1.2);
    state.update(1 / 30);
    expect(state.yaw).toBeGreaterThan(0);
    expect(state.away).toBe(false);

    state.setTargetYaw(2.3);
    settle(state);
    expect(angleDistance(state.yaw, 2.3)).toBeLessThan(0.01);
    expect(state.away).toBe(false);

    state.setAway(true);
    expect(state.away).toBe(true);
    settle(state);
    expect(angleDistance(state.yaw, Math.PI)).toBeLessThan(0.01);
    expect(state.turning).toBe(false);

    state.setAway(false);
    expect(state.away).toBe(false);
    settle(state);
    expect(angleDistance(state.yaw, 0)).toBeLessThan(0.01);
  });

  it.each([0, 45, 90, 135, 180, -45, -90, -135])(
    '从 0 到 %i° 收敛到目标且不整圈旋转',
    (degrees) => {
      const state = new TurnState();
      const target = degrees * Math.PI / 180;
      state.setTargetYaw(target);
      let travelled = 0;
      let previous = state.yaw;
      for (let i = 0; i < 240; i += 1) {
        state.update(1 / 30);
        travelled += Math.abs(shortestAngleDelta(previous, state.yaw));
        previous = state.yaw;
      }
      expect(angleDistance(state.yaw, target)).toBeLessThan(0.01);
      expect(travelled).toBeLessThanOrEqual(Math.abs(target) + 0.05);
      expect(Number.isFinite(state.yaw)).toBe(true);
    },
  );

  it('跨 ±π 走最短弧，而不是绕过整圈', () => {
    const state = new TurnState();
    state.setTargetYaw(2.8);
    settle(state);
    state.setTargetYaw(-2.8);
    let travelled = 0;
    let previous = state.yaw;
    for (let i = 0; i < 240; i += 1) {
      state.update(1 / 60);
      travelled += Math.abs(shortestAngleDelta(previous, state.yaw));
      previous = state.yaw;
    }
    expect(angleDistance(state.yaw, -2.8)).toBeLessThan(0.01);
    expect(travelled).toBeLessThan(0.9);
  });

  it('相同输入序列结果一致；dt=0/NaN/大 dt 不产生 NaN 或整圈', () => {
    const a = new TurnState();
    const b = new TurnState();
    for (const state of [a, b]) {
      state.setTargetYaw(2.3);
      state.update(0);
      state.update(Number.NaN);
      state.update(Number.POSITIVE_INFINITY);
      state.update(0.5);
      state.update(1 / 30);
    }
    expect(a.yaw).toBe(b.yaw);
    expect(Number.isFinite(a.yaw)).toBe(true);
    expect(Math.abs(a.yaw)).toBeLessThan(Math.PI);
    expect(() => a.setTargetYaw(Number.NaN)).not.toThrow();
    expect(a.setTargetYaw(Number.NaN)).toBe(false);
  });

  it('旧 generation 不能覆盖新目标；clearTarget 尊重显式背对', () => {
    const state = new TurnState();
    expect(state.setTargetYaw(1.1, 5)).toBe(true);
    expect(state.generation).toBe(5);
    expect(state.setTargetYaw(2.2, 4)).toBe(false);
    expect(state.targetYaw).toBeCloseTo(1.1, 6);
    expect(state.setTargetYaw(2.2, 6)).toBe(true);
    expect(state.targetYaw).toBeCloseTo(2.2, 6);

    state.clearTarget();
    expect(state.targetYaw).toBe(0);
    state.setAway(true);
    state.clearTarget();
    expect(state.targetYaw).toBeCloseTo(Math.PI, 6);
  });
});
