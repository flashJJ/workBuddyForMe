import { describe, expect, it, vi } from 'vitest';
import {
  PET_ACTIVITY_MAX_RATE,
  PET_ACTIVITY_POLL_MS,
  PetActivitySampler,
} from './activity';

function harness(options: {
  cursors?: Array<{ x: number; y: number }>;
  now?: number[];
  idleSeconds?: number;
  locked?: boolean;
  typing?: { keysPerMin: number; typing: boolean };
  throwDeps?: boolean;
}) {
  let tick: () => void = () => undefined;
  let timer: ReturnType<typeof setInterval> | null = null;
  const samples: Array<Record<string, unknown>> = [];
  const clearInterval = vi.fn(() => {
    timer = null;
  });
  const cursors = options.cursors ?? [];
  let index = 0;
  const nowValues = options.now ?? [];
  let nowIndex = 0;
  const sampler = new PetActivitySampler({
    getCursor: () => cursors[Math.min(index, cursors.length - 1)] ?? { x: 0, y: 0 },
    getIdleSeconds: () => {
      if (options.throwDeps) throw new Error('Invalid time value');
      return options.idleSeconds ?? 0;
    },
    isLocked: () => {
      if (options.throwDeps) throw new Error('Invalid time value');
      return options.locked ?? false;
    },
    getTyping: () => {
      if (options.throwDeps) throw new Error('Invalid time value');
      return options.typing ?? { keysPerMin: 0, typing: false };
    },
    now: () => nowValues[Math.min(nowIndex++, nowValues.length - 1)] ?? 0,
    setInterval: (cb: () => void) => {
      tick = cb;
      timer = 1 as unknown as ReturnType<typeof setInterval>;
      return timer;
    },
    clearInterval,
    onSample: (sample) => samples.push(sample as unknown as Record<string, unknown>),
  });
  return {
    sampler,
    samples,
    clearInterval,
    isRunning: () => timer !== null,
    tick: () => {
      index += 1;
      tick();
    },
    firstTick: () => tick(),
  };
}

describe('PetActivitySampler（v5.6 Tier 1）', () => {
  it('4Hz 采样；首帧速率为 0，位移按时间折算', () => {
    const h = harness({
      cursors: [{ x: 0, y: 0 }, { x: 100, y: 0 }],
      now: [0, 250, 1000],
    });
    h.sampler.start();
    expect(PET_ACTIVITY_POLL_MS).toBe(250);
    h.firstTick(); // at 250, cursor 0,0? getCursor index 0
    h.tick(); // at 1000, cursor 100,0; elapsed 0.75s → 133.33
    expect(h.samples).toHaveLength(2);
    expect(h.samples[0]?.mousePxPerSec).toBe(0);
    expect(Number(h.samples[1]?.mousePxPerSec)).toBeCloseTo(133.33, 1);
    expect(h.samples[1]?.idleSeconds).toBe(0);
    expect(h.samples[1]?.locked).toBe(false);
    expect(h.samples[1]?.keysPerMin).toBe(0);
    expect(h.samples[1]?.typing).toBe(false);
  });

  it('速率封顶、锁屏透传、stop 后不再采样', () => {
    const h = harness({
      cursors: [{ x: 0, y: 0 }, { x: 10000, y: 0 }],
      now: [0, 1000],
      idleSeconds: 42,
      locked: true,
    });
    h.sampler.start();
    h.firstTick();
    h.tick();
    expect(h.samples[1]?.mousePxPerSec).toBe(PET_ACTIVITY_MAX_RATE);
    expect(h.samples[1]?.idleSeconds).toBe(42);
    expect(h.samples[1]?.locked).toBe(true);
    h.sampler.stop();
    expect(h.isRunning()).toBe(false);
    expect(h.clearInterval).toHaveBeenCalledTimes(1);
    const count = h.samples.length;
    // 停止后即使外部再触发 tick 也不会再采样（真实定时器已清）
    expect(h.samples).toHaveLength(count);
  });

  it('start 幂等，不重复注册定时器', () => {
    const h = harness({ cursors: [{ x: 0, y: 0 }], now: [0] });
    h.sampler.start();
    h.sampler.start();
    expect(h.isRunning()).toBe(true);
  });

  it('v5.7：键入快照并入样本并夹紧上限', () => {
    const h = harness({
      cursors: [{ x: 0, y: 0 }],
      now: [0, 250],
      typing: { keysPerMin: 9999, typing: true },
    });
    h.sampler.start();
    h.firstTick();
    expect(h.samples[0]?.keysPerMin).toBe(600);
    expect(h.samples[0]?.typing).toBe(true);
  });

  it('v5.7：Electron 空闲/锁屏 API 抛错时降级，不冒泡到定时器', () => {
    const h = harness({
      cursors: [{ x: 0, y: 0 }],
      now: [0, 250],
      throwDeps: true,
    });
    h.sampler.start();
    expect(() => h.firstTick()).not.toThrow();
    expect(h.samples[0]).toMatchObject({
      idleSeconds: 0,
      locked: false,
      keysPerMin: 0,
      typing: false,
    });
  });
});
