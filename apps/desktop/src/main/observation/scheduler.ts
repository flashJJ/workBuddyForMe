/** v7.67 M2：观察调度器（setTimeout、单飞互斥、失败退避 ≤30 分钟、暂停清定时器、恢复不补跑）。 */
import type { ObservationTickOutcome } from './contracts';

export const OBSERVATION_MAX_BACKOFF_MS = 30 * 60 * 1000;

export interface ObservationSchedulerTimers {
  setTimeout(cb: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
}

export interface ObservationSchedulerOptions {
  timers?: ObservationSchedulerTimers;
  now?: () => number;
  maxBackoffMs?: number;
}

export interface ObservationScheduler {
  /** 武装并按完整间隔排下一次；重复武装重置调度与失败计数 */
  arm(intervalMs: number, run: () => Promise<ObservationTickOutcome>): void;
  /** 设置变更重排：保留武装/暂停态，重置失败计数并按完整间隔排下一次 */
  rearm(intervalMs: number): void;
  /** 清除数据后重排：保留武装/暂停态，重置失败计数并按完整间隔排下一次 */
  resetSchedule(): void;
  pause(): void;
  resume(): void;
  cancel(): void;
  isArmed(): boolean;
  isPaused(): boolean;
  isRunning(): boolean;
  failures(): number;
  nextRunAt(): number | null;
  intervalMs(): number;
}

/** 失败退避：interval × 2^failures，上限 maxBackoffMs（默认 30 分钟） */
export function backoffDelayMs(
  intervalMs: number,
  failures: number,
  maxMs: number = OBSERVATION_MAX_BACKOFF_MS,
): number {
  if (!Number.isFinite(intervalMs) || intervalMs <= 0) return maxMs;
  const exponent = Math.min(Math.max(0, Math.floor(failures)), 10);
  return Math.min(maxMs, Math.round(intervalMs * 2 ** exponent));
}

const defaultTimers: ObservationSchedulerTimers = {
  setTimeout: (cb, ms) => setTimeout(cb, ms),
  clearTimeout: (id) => clearTimeout(id as NodeJS.Timeout),
};

export function createObservationScheduler(
  options: ObservationSchedulerOptions = {},
): ObservationScheduler {
  const timers = options.timers ?? defaultTimers;
  const now = options.now ?? Date.now;
  const maxBackoffMs = options.maxBackoffMs ?? OBSERVATION_MAX_BACKOFF_MS;

  let armed = false;
  let paused = false;
  let failuresCount = 0;
  let currentIntervalMs = 0;
  let nextAt: number | null = null;
  let timer: unknown = null;
  let activeRunId = 0;
  let runSeq = 0;
  let epoch = 0;
  let task: (() => Promise<ObservationTickOutcome>) | null = null;

  const clearTimer = (): void => {
    if (timer !== null) {
      timers.clearTimeout(timer);
      timer = null;
    }
    nextAt = null;
  };

  const schedule = (delayMs: number): void => {
    clearTimer();
    if (!armed || paused || !task) return;
    nextAt = now() + delayMs;
    timer = timers.setTimeout(() => {
      timer = null;
      nextAt = null;
      void start();
    }, delayMs);
  };

  const start = async (): Promise<void> => {
    if (!armed || paused || activeRunId !== 0 || !task) return;
    const runId = ++runSeq;
    const runEpoch = epoch;
    activeRunId = runId;
    let outcome: ObservationTickOutcome = 'skipped';
    try {
      outcome = await task();
    } catch {
      outcome = 'failure';
    }
    if (activeRunId === runId) activeRunId = 0;
    if (runEpoch !== epoch || !armed || paused) return;
    if (outcome === 'failure') failuresCount += 1;
    else failuresCount = 0;
    const delay = outcome === 'failure'
      ? backoffDelayMs(currentIntervalMs, failuresCount, maxBackoffMs)
      : currentIntervalMs;
    schedule(delay);
  };

  return {
    arm(intervalMs, run) {
      epoch += 1;
      activeRunId = 0;
      armed = true;
      paused = false;
      failuresCount = 0;
      currentIntervalMs = intervalMs;
      task = run;
      schedule(intervalMs);
    },
    rearm(intervalMs) {
      if (!armed) return;
      epoch += 1;
      activeRunId = 0;
      failuresCount = 0;
      currentIntervalMs = intervalMs;
      if (!paused) schedule(intervalMs);
      else clearTimer();
    },
    resetSchedule() {
      if (!armed) return;
      epoch += 1;
      activeRunId = 0;
      failuresCount = 0;
      if (!paused) schedule(currentIntervalMs);
      else clearTimer();
    },
    pause() {
      paused = true;
      epoch += 1;
      activeRunId = 0;
      clearTimer();
    },
    resume() {
      if (!armed) return;
      paused = false;
      epoch += 1;
      activeRunId = 0;
      failuresCount = 0;
      schedule(currentIntervalMs);
    },
    cancel() {
      armed = false;
      paused = false;
      epoch += 1;
      activeRunId = 0;
      failuresCount = 0;
      nextAt = null;
      task = null;
      clearTimer();
    },
    isArmed: () => armed,
    isPaused: () => paused,
    isRunning: () => activeRunId !== 0,
    failures: () => failuresCount,
    nextRunAt: () => nextAt,
    intervalMs: () => currentIntervalMs,
  };
}
