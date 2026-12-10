import { describe, expect, it } from 'vitest';
import { actionWeight, LIMB_FIDGET, LimbFidgetSchedule } from '../../arms/limb-fidget';

describe('LimbFidgetSchedule', () => {
  it('首次延迟后启动，单侧动作淡入并保持', () => {
    const schedule = new LimbFidgetSchedule(1, () => 0.5);
    expect(schedule.sample(LIMB_FIDGET.firstDelayMs - 1, false).weight).toBe(0);
    const start = schedule.sample(LIMB_FIDGET.firstDelayMs, false);
    expect(start).toMatchObject({ kind: 'hand', side: 'left', weight: 0 });
    expect(schedule.sample(LIMB_FIDGET.firstDelayMs + 650, false).weight).toBeCloseTo(1, 6);
    expect(schedule.sample(LIMB_FIDGET.firstDelayMs + 1_500, false).kind).toBe('hand');
  });

  it('blocked 立即撤销，恢复后重新等待，不补做旧动作', () => {
    const schedule = new LimbFidgetSchedule(1, () => 0.5);
    schedule.sample(LIMB_FIDGET.firstDelayMs, false);
    expect(schedule.sample(LIMB_FIDGET.firstDelayMs + 650, false).weight).toBe(1);
    expect(schedule.sample(LIMB_FIDGET.firstDelayMs + 750, true).weight).toBe(0);
    expect(schedule.sample(100_000, true).weight).toBe(0);
    const resumedAt = 100_000;
    schedule.sample(resumedAt, false);
    expect(schedule.sample(resumedAt + LIMB_FIDGET.minGapMs - 1, false).weight).toBe(0);
    const next = resumedAt + LIMB_FIDGET.minGapMs + LIMB_FIDGET.jitterMs + 100;
    schedule.sample(next, false);
    expect(schedule.sample(next + 650, false).weight).toBe(1);
  });

  it('动作结束后进入下一次间隔，reset 清理代际', () => {
    const schedule = new LimbFidgetSchedule(1, () => 0);
    schedule.sample(9_000, false);
    expect(schedule.sample(20_000, false).weight).toBe(0);
    schedule.reset(30_000);
    expect(schedule.sample(30_000 + LIMB_FIDGET.firstDelayMs - 1, false).weight).toBe(0);
    expect(schedule.sample(30_000 + LIMB_FIDGET.firstDelayMs, false).kind).toBe('hand');
  });

  it('包络首尾为 0，淡出终点不跳变', () => {
    const duration = LIMB_FIDGET.handMs;
    expect(actionWeight(0, duration)).toBe(0);
    expect(actionWeight(650, duration)).toBeCloseTo(1, 6);
    expect(actionWeight(1_500, duration)).toBeLessThan(1);
    expect(actionWeight(duration - 1, duration)).toBeGreaterThan(0);
    expect(actionWeight(duration, duration)).toBe(0);
  });
});
