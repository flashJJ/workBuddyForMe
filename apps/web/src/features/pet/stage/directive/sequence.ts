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

export type PetSequenceStepStatus = 'started' | 'completed' | 'failed' | 'aborted' | 'skipped';

export interface PetSequenceStepIntentTrace {
  intentId: string;
  channels: readonly string[];
}

export interface PetSequenceStepEvent {
  index: number;
  atMs: number;
  kind: PetPerformanceAction['kind'];
  status: PetSequenceStepStatus;
  at: number;
  reason?: PetPerformanceRejection;
  /** 仅 U2-1 已归一化的真实执行链提供；不包含 payload。 */
  intent?: PetSequenceStepIntentTrace;
}

export interface PetSequenceDeps {
  execute(action: PetPerformanceAction): Promise<PetDirectiveOutcome>;
  setTimeout?: (callback: () => void, ms: number) => ReturnType<typeof setTimeout>;
  clearTimeout?: (handle: ReturnType<typeof setTimeout>) => void;
  /** 外部取消标记；在调度下一步前检查，避免 abort 与定时器回调竞态。 */
  isCancelled?: () => boolean;
  /** 只读步骤轨迹；不得携带台词正文或模型 payload。 */
  onStep?: (event: PetSequenceStepEvent) => void;
  /** 父结果可能先返回；等全部已启动步骤退出后再关闭调试轨迹。 */
  onTraceIdle?: () => void;
  cancelReason?: () => PetPerformanceRejection | undefined;
  now?: () => number;
  /** 为真实 runner 的步骤附加稳定子 Intent 关联；返回 null 时不伪造映射。 */
  intentForStep?: (index: number, action: PetPerformanceAction) => PetSequenceStepIntentTrace | null;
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
  let aborted: Extract<PetDirectiveOutcome, { ok: false }> | null = null;
  let resolveDone: (outcome: PetDirectiveOutcome) => void = () => undefined;
  const started = new Set<number>();
  const terminal = new Set<number>();
  let traceIdleNotified = false;
  const notifyTraceIdle = () => {
    if (!finished || pending > 0 || traceIdleNotified) return;
    traceIdleNotified = true;
    deps.onTraceIdle?.();
  };
  const now = deps.now ?? Date.now;
  const emit = (index: number, status: PetSequenceStepStatus, reason?: PetPerformanceRejection) => {
    const item = sequence.items[index];
    if (!item || terminal.has(index)) return;
    if (status !== 'started') terminal.add(index);
    const intent = deps.intentForStep?.(index, item.directive);
    deps.onStep?.({
      index, atMs: item.atMs, kind: item.directive.kind, status, at: now(),
      ...(reason ? { reason } : {}),
      ...(intent ? { intent } : {}),
    });
  };
  const skipPending = (reason?: PetPerformanceRejection) => {
    for (let index = 0; index < sequence.items.length; index += 1) {
      if (!started.has(index)) emit(index, 'skipped', reason);
    }
  };

  const done = new Promise<PetDirectiveOutcome>((resolve) => {
    resolveDone = resolve;
  });

  const finish = (outcome: PetDirectiveOutcome): void => {
    if (finished) return;
    finished = true;
    for (const timer of timers) clearTimer(timer);
    timers.clear();
    skipPending(outcome.ok ? undefined : outcome.reason);
    resolveDone(outcome);
    notifyTraceIdle();
  };

  const maybeDone = (): void => {
    if (finished || pending > 0) return;
    if (aborted) finish(aborted);
    else if (timelineDone) finish({ ok: true });
  };

  const run = (index: number): void => {
    if (finished || deps.isCancelled?.()) return;
    const item = sequence.items[index];
    if (!item) return;
    const action = item.directive;
    started.add(index);
    emit(index, 'started');
    pending += 1;
    void deps
      .execute(action)
      .then((outcome) => {
        pending -= 1;
        const externalReason = aborted?.reason ?? deps.cancelReason?.();
        const stepAborted = Boolean(externalReason) || (!outcome.ok && outcome.status === 'aborted');
        const status = stepAborted ? 'aborted' : outcome.ok ? 'completed' : 'failed';
        const reason = externalReason ?? (outcome.ok ? undefined : outcome.reason);
        emit(index, status, reason);
        if (aborted) {
          maybeDone();
          notifyTraceIdle();
          return;
        }
        if (finished) { notifyTraceIdle(); return; }
        if (!outcome.ok) {
          finish(outcome);
          notifyTraceIdle();
          return;
        }
        maybeDone();
        notifyTraceIdle();
      })
      .catch(() => {
        pending -= 1;
        const outcome = { ok: false as const, reason: 'unsupported_avatar' as const, detail: '指令执行异常' };
        const cancelReason = aborted?.reason ?? deps.cancelReason?.();
        emit(index, cancelReason ? 'aborted' : 'failed', cancelReason ?? outcome.reason);
        if (aborted) maybeDone();
        else finish(outcome);
        notifyTraceIdle();
      });
  };

  sequence.items.forEach((item, index) => {
    if (item.atMs <= 0) {
      run(index);
      return;
    }
    const timer = setTimer(() => {
      timers.delete(timer);
      run(index);
    }, item.atMs);
    timers.add(timer);
  });

  const completion = setTimer(() => {
    timers.delete(completion);
    timelineDone = true;
    maybeDone();
  }, sequenceTotalMs(sequence));
  timers.add(completion);

  return {
    done,
    abort: (reason, detail) => {
      if (finished || aborted) return;
      aborted = { ok: false, reason, detail, status: 'aborted' };
      for (const timer of timers) clearTimer(timer);
      timers.clear();
      skipPending(reason);
      // 已启动的座椅/道具 Promise 可能还要完成起身或卸载；等它们退出再发最终回执。
      maybeDone();
    },
  };
}
