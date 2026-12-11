import { describe, expect, it } from 'vitest';
import { BlinkSchedule } from '../gesture';

describe('BlinkSchedule', () => {
  it('同种子的间隔可复现且处于安全范围，说话间隔更短', () => {
    const a = new BlinkSchedule(9);
    const b = new BlinkSchedule(9);
    const idle = Array.from({ length: 30 }, () => a.nextDelaySeconds(false));
    expect(idle).toEqual(Array.from({ length: 30 }, () => b.nextDelaySeconds(false)));
    expect(idle.every((value) => value >= 1.6 && value <= 8.5)).toBe(true);
    const speaking = new BlinkSchedule(9).nextDelaySeconds(true);
    expect(speaking).toBeLessThanOrEqual(new BlinkSchedule(9).nextDelaySeconds(false));
  });

  it('倾听间隔与普通待机可区分，且仍在安全范围', () => {
    const idle = new BlinkSchedule(12).nextDelaySeconds(false, false);
    const listening = new BlinkSchedule(12).nextDelaySeconds(false, true);
    expect(listening).toBeGreaterThan(idle);
    expect(listening).toBeGreaterThanOrEqual(1.6);
    expect(listening).toBeLessThanOrEqual(8.5);
  });

  it('双眨一次采样返回短间隔，未命中时为 null', () => {
    expect(new BlinkSchedule(1, () => 0).nextDoubleBlink()).toEqual({ delayMs: 180 });
    expect(new BlinkSchedule(1, () => 0.5).nextDoubleBlink()).toBeNull();
  });
});
