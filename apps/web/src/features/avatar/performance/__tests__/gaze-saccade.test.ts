import { describe, expect, it } from 'vitest';
import { GazeSaccadeState } from '../gaze';

describe('GazeSaccadeState', () => {
  it('固定种子产生可复现且有界的扫视，结束后回到下一轮间隔', () => {
    const run = () => {
      const state = new GazeSaccadeState({ seed: 23 });
      const samples = [];
      for (let now = 0; now < 12_000; now += 100) samples.push(state.update(now, 0.1, false));
      return samples;
    };
    const a = run();
    expect(a).toEqual(run());
    for (const sample of a) {
      expect(Math.abs(sample.yaw)).toBeLessThanOrEqual(0.035);
      expect(Math.abs(sample.pitch)).toBeLessThanOrEqual(0.014);
      expect(Number.isFinite(sample.yaw)).toBe(true);
    }
    expect(a.some((sample) => Math.abs(sample.yaw) > 0.01)).toBe(true);
    let previous = 0;
    for (const sample of a) {
      expect(Math.abs(sample.yaw - previous)).toBeLessThan(0.02);
      previous = sample.yaw;
    }
  });

  it('muted/睡眠/背对立即清零，恢复后不补做旧扫视', () => {
    const state = new GazeSaccadeState({ seed: 1, minIntervalMs: 100 });
    state.update(200, 0.1, false);
    const muted = state.update(300, 0.1, true);
    expect(muted).toEqual({ yaw: 0, pitch: 0 });
    const recovered = state.update(310, 0.1, false);
    expect(recovered).toEqual({ yaw: 0, pitch: 0 });
  });
});
