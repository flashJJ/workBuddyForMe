import { describe, expect, it } from 'vitest';
import { actionWeight, LIMB_FIDGET, LimbFidgetSchedule } from '../../arms/limb-fidget';

describe('LimbFidgetSchedule', () => {
  it('首次随机延迟为 4–7s，启动后单侧淡入', () => {
    const schedule = new LimbFidgetSchedule(1, () => 0.5);
    const startAt = LIMB_FIDGET.firstDelayMs + LIMB_FIDGET.firstJitterMs * 0.5;
    expect(schedule.sample(startAt - 1, false).weight).toBe(0);
    expect(schedule.sample(startAt, false)).toMatchObject({ kind: 'hand', side: 'left', weight: 0 });
    expect(schedule.sample(startAt + 650, false).weight).toBeCloseTo(1, 6);
  });

  it('blocked 不补做；恢复后的随机间隔为 6–12s', () => {
    const schedule = new LimbFidgetSchedule(1, () => 0.5);
    const startAt = 5_500;
    schedule.sample(startAt, false);
    expect(schedule.sample(startAt + 650, false).weight).toBe(1);
    expect(schedule.sample(startAt + 750, true).weight).toBe(0);
    const resumedAt = 100_000;
    schedule.sample(resumedAt, true);
    expect(schedule.sample(resumedAt + LIMB_FIDGET.minGapMs - 1, false).weight).toBe(0);
    const next = resumedAt + LIMB_FIDGET.minGapMs + LIMB_FIDGET.jitterMs * 0.5 + 1;
    schedule.sample(next, false);
    expect(schedule.sample(next + 650, false).weight).toBe(1);
  });

  it('动作结束后重新排队，reset 清理代际与随机首延迟', () => {
    const schedule = new LimbFidgetSchedule(1, () => 0);
    schedule.sample(LIMB_FIDGET.firstDelayMs, false);
    expect(schedule.sample(20_000, false).weight).toBe(0);
    schedule.reset(30_000);
    expect(schedule.sample(33_999, false).weight).toBe(0);
    expect(schedule.sample(34_000, false).kind).toBe('hand');
  });

  it('包络首尾为 0，峰值后立即回落', () => {
    const duration = LIMB_FIDGET.handMs;
    expect(actionWeight(0, duration)).toBe(0);
    expect(actionWeight(650, duration)).toBeCloseTo(1, 6);
    expect(actionWeight(1_500, duration)).toBeLessThan(1);
    expect(actionWeight(duration - 1, duration)).toBeGreaterThan(0);
    expect(actionWeight(duration, duration)).toBe(0);
  });
});
