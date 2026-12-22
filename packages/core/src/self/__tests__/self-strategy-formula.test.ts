import { describe, expect, it } from 'vitest';
import {
  computeStrategyOutcome,
  decayedStrategyConfidence,
  nextStrategyConfidence,
  shouldRetireStrategy,
} from '../self-strategy';

describe('v5.8 自学习策略公式', () => {
  it('EMA：成功升、失败降，并夹在 0.05–0.95', () => {
    expect(nextStrategyConfidence(0.5, true)).toBeCloseTo(0.6, 5);
    expect(nextStrategyConfidence(0.5, false)).toBeCloseTo(0.4, 5);
    expect(nextStrategyConfidence(0.94, true)).toBe(0.95);
    expect(nextStrategyConfidence(0.06, false)).toBe(0.05);
  });

  it('周衰减向 0.5 收敛', () => {
    expect(decayedStrategyConfidence(0.9)).toBeCloseTo(0.86, 5);
    expect(decayedStrategyConfidence(0.1)).toBeCloseTo(0.14, 5);
    expect(decayedStrategyConfidence(0.5)).toBe(0.5);
  });

  it('退役阈值：低置信度且试次足够', () => {
    expect(shouldRetireStrategy(0.3, 5)).toBe(true);
    expect(shouldRetireStrategy(0.3, 4)).toBe(false);
    expect(shouldRetireStrategy(0.4, 10)).toBe(false);
  });

  it('单次结果字段：试次/成功数/状态/时间', () => {    const now = new Date('2026-11-28T12:00:00.000Z');
    const fields = computeStrategyOutcome(
      { confidence: 0.3, trials: 4, successes: 2, status: 'active' },
      true,
      now,
    );
    expect(fields.confidence).toBeCloseTo(0.44, 5);
    expect(fields.trials).toBe(5);
    expect(fields.successes).toBe(3);
    expect(fields.status).toBe('active');
    expect(fields.lastOutcomeAt).toBe(now.toISOString());

    const retired = computeStrategyOutcome(
      { confidence: 0.3, trials: 4, successes: 0, status: 'active' },
      false,
      now,
    );
    expect(retired.confidence).toBeCloseTo(0.24, 5);
    expect(retired.status).toBe('retired');
  });
});
