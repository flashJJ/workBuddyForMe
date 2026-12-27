import { describe, expect, it, vi } from 'vitest';
import {
  backoffDelayMs,
  createObservationScheduler,
  OBSERVATION_MAX_BACKOFF_MS,
  type ObservationSchedulerTimers,
} from '../scheduler';

function fakeTimers(): ObservationSchedulerTimers & {
  delays: () => number[];
  count: () => number;
  fire: () => void;
} {
  let nextId = 1;
  let now = 0;
  const pending = new Map<number, { cb: () => void; ms: number }>();
  return {
    setTimeout(cb, ms) {
      const id = nextId++;
      pending.set(id, { cb, ms });
      now += 0;
      return id;
    },
    clearTimeout(id) {
      pending.delete(id as number);
    },
    delays: () => [...pending.values()].map((item) => item.ms),
    count: () => pending.size,
    fire() {
      const entry = [...pending.entries()].at(-1);
      if (!entry) return;
      pending.delete(entry[0]);
      entry[1].cb();
    },
  };
}

const flush = async (): Promise<void> => {
  for (let i = 0; i < 6; i += 1) await Promise.resolve();
};

describe('observation/scheduler（v7.67 M2）', () => {
  it('武装后按完整间隔 setTimeout 调度，不秒级轮询；成功后保持间隔', async () => {
    const timers = fakeTimers();
    let clock = 1000;
    const scheduler = createObservationScheduler({ timers, now: () => clock });
    const task = vi.fn(async () => 'success' as const);
    scheduler.arm(300_000, task);
    expect(timers.delays()).toEqual([300_000]);
    expect(scheduler.nextRunAt()).toBe(301_000);
    timers.fire();
    await flush();
    expect(task).toHaveBeenCalledTimes(1);
    expect(timers.delays()).toEqual([300_000]);
    expect(scheduler.failures()).toBe(0);
    clock += 1;
    scheduler.cancel();
    expect(timers.count()).toBe(0);
  });

  it('连续失败按 interval × 2^failures 退避且封顶 30 分钟；成功后清零', async () => {
    const timers = fakeTimers();
    let outcome: 'success' | 'failure' = 'failure';
    const scheduler = createObservationScheduler({ timers });
    scheduler.arm(300_000, async () => outcome);
    timers.fire();
    await flush();
    expect(scheduler.failures()).toBe(1);
    expect(timers.delays()).toEqual([600_000]);
    timers.fire();
    await flush();
    expect(scheduler.failures()).toBe(2);
    expect(timers.delays()).toEqual([1_200_000]);
    outcome = 'success';
    timers.fire();
    await flush();
    expect(scheduler.failures()).toBe(0);
    expect(timers.delays()).toEqual([300_000]);
    expect(backoffDelayMs(300_000, 10)).toBe(OBSERVATION_MAX_BACKOFF_MS);
    expect(backoffDelayMs(600_000, 2)).toBe(OBSERVATION_MAX_BACKOFF_MS);
  });

  it('暂停清定时器并丢弃在途结果；恢复从完整间隔开始不立即补跑', async () => {
    const timers = fakeTimers();
    let resolveTask!: (value: 'success') => void;
    const scheduler = createObservationScheduler({ timers });
    scheduler.arm(120_000, () => new Promise((resolve) => {
      resolveTask = resolve;
    }));
    timers.fire();
    expect(scheduler.isRunning()).toBe(true);
    scheduler.pause();
    expect(scheduler.isPaused()).toBe(true);
    expect(timers.count()).toBe(0);
    resolveTask('success');
    await flush();
    expect(timers.count()).toBe(0);
    scheduler.resume();
    expect(scheduler.isPaused()).toBe(false);
    expect(timers.delays()).toEqual([120_000]);
  });

  it('设置变更重排（rearm）重置失败计数与完整间隔；重复暂停/恢复幂等', async () => {
    const timers = fakeTimers();
    const scheduler = createObservationScheduler({ timers });
    scheduler.arm(300_000, async () => 'failure');
    timers.fire();
    await flush();
    expect(scheduler.failures()).toBe(1);
    scheduler.rearm(120_000);
    expect(scheduler.failures()).toBe(0);
    expect(timers.delays()).toEqual([120_000]);
    scheduler.rearm(900_000);
    expect(timers.delays()).toEqual([900_000]);
    scheduler.cancel();
    scheduler.resume();
    expect(timers.count()).toBe(0);
    expect(scheduler.isArmed()).toBe(false);
  });
});
