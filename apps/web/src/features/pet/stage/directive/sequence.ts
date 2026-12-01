/**
 * v6.3 M2：sequence 时间轴调度（纯逻辑，可单测）。
 *
 * 按 `atMs` 触发单步动作；任一步失败立即以其原因结束；
 * 全部动作结束且到达时间轴末尾才回 `completed`。
 * 门控打断由调用方 `abort()` 触发，回 `aborted`。
 */
import {
  estimatePerformanceActionMs,
  sequenceDirectiveDurationMs,
  type PetPerformanceAction,
  type PetPerformanceRejection,
  type PetSequenceDirective,
} from '@wbfm/shared/schemas';
import type { PetDirectiveOutcome } from './execute';

export interface PetSequenceDeps {
  execute(action: PetPerformanceAction): Promise<PetDirectiveOutcome>;
  setTimeout?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
}

export interface PetSequenceHandle {
  done: Promise<PetDirectiveOutcome>;
  abort(reason: PetPerformanceRejection, detail: string): void;
}

/** 时间轴总长：显式 totalMs 与「末步 atMs + 动作估算」取大，避免显式值截断动作 */
export function sequenceTotalMs(sequence: PetSequenceDirective): number {
  const estimated = Math.max(
    0,
    ...sequence.items.map(
      (item) => item.atMs + estimatePerformanceActionMs(item.directive),
    ),
  );
  return Math.max(sequenceDirectiveDurationMs(sequence), estimated);
}

export function startPetSequence(
  sequence: PetSequenceDirective,
  deps: PetSequenceDeps,
): PetSequenceHandle {
  const setTimer = deps.setTimeout ?? setTimeout;
  const clearTimer = deps.clearTimeout ?? clearTimeout;
  const timers = new Set<ReturnType<typeof setTimeout>>();
  let finished = false;
  let timelineDone = false;
  let pending = 0;
  let resolveDone: (outcome: PetDirectiveOutcome) => void = () => undefined;

  const done = new Promise<PetDirectiveOutcome>((resolve) => {
    resolveDone = resolve;
  });

  const finish = (outcome: PetDirectiveOutcome): void => {
    if (finished) return;
    finished = true;
    for (const timer of timers) clearTimer(timer);
    timers.clear();
    resolveDone(outcome);
  };

  const maybeDone = (): void => {
    if (!finished && timelineDone && pending === 0) finish({ ok: true });
  };

  const run = (action: PetPerformanceAction): void => {
    pending += 1;
    void deps
      .execute(action)
      .then((outcome) => {
        pending -= 1;
        if (!outcome.ok) {
          finish(outcome);
          return;
        }
        maybeDone();
      })
      .catch(() => {
        pending -= 1;
        finish({ ok: false, reason: 'unsupported_avatar', detail: '指令执行异常' });
      });
  };

  for (const item of sequence.items) {
    if (item.atMs <= 0) {
      run(item.directive);
      continue;
    }
    const timer = setTimer(() => {
      timers.delete(timer);
      run(item.directive);
    }, item.atMs);
    timers.add(timer);
  }

  const completion = setTimer(() => {
    timers.delete(completion);
    timelineDone = true;
    maybeDone();
  }, sequenceTotalMs(sequence));
  timers.add(completion);

  return {
    done,
    abort: (reason, detail) => finish({ ok: false, reason, detail, status: 'aborted' }),
  };
}
