import { describe, expect, it } from 'vitest';
import {
  PET_TYPING_MAX_EVENTS,
  PET_TYPING_WINDOW_MS,
  PetTypingAggregator,
} from './typing';

describe('PetTypingAggregator（v5.7 键入节奏）', () => {
  it('60s 窗口内计数，窗口外自动淘汰', () => {
    const agg = new PetTypingAggregator();
    agg.recordKey(1_000);
    agg.recordKey(2_000);
    expect(agg.snapshot(2_500)).toEqual({ keysPerMin: 2, typing: true });
    expect(agg.snapshot(1_000 + PET_TYPING_WINDOW_MS + 1)).toEqual({
      keysPerMin: 1,
      typing: false,
    });
    expect(agg.snapshot(2_000 + PET_TYPING_WINDOW_MS + 1)).toEqual({
      keysPerMin: 0,
      typing: false,
    });
  });

  it('连续输入 3s 内为 true，超过后为 false', () => {
    const agg = new PetTypingAggregator();
    agg.recordKey(10_000);
    expect(agg.snapshot(12_999).typing).toBe(true);
    expect(agg.snapshot(13_001).typing).toBe(false);
    expect(agg.snapshot(13_001).keysPerMin).toBe(1);
  });

  it('高频输入按上限截断，不无限增长', () => {
    const agg = new PetTypingAggregator();
    for (let i = 0; i < PET_TYPING_MAX_EVENTS + 50; i += 1) agg.recordKey(i);
    expect(agg.snapshot(PET_TYPING_MAX_EVENTS + 60).keysPerMin).toBe(PET_TYPING_MAX_EVENTS);
  });

  it('reset 清空；非法时间戳被忽略', () => {
    const agg = new PetTypingAggregator();
    agg.recordKey(Number.NaN);
    agg.recordKey(-1);
    agg.recordKey(5_000);
    expect(agg.snapshot(5_000).keysPerMin).toBe(1);
    agg.reset();
    expect(agg.snapshot(5_000)).toEqual({ keysPerMin: 0, typing: false });
  });
});
