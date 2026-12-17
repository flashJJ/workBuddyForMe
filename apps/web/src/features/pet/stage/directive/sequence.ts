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
import type { PetDirectiveDegradation, PetDirectiveOutcome } from './execute';
import type { DirectiveActivityTree } from './runtime/tree/activity-tree';

export type PetSequenceStepStatus = 'started' | 'completed' | 'failed' | 'aborted' | 'skipped';
export type PetSequenceFailurePolicy = 'abort' | 'degrade';

const TERMINAL_STEP_FAILURES: ReadonlySet<PetPerformanceRejection> = new Set([
  'cancelled', 'quiet', 'sleeping', 'dnd', 'busy', 'channel_offline', 'budget_exceeded',
]);

/** 子失败策略：默认旧语义 abort；degrade 仅跳过步骤级能力失败，不吞门控/取消/传输失败。 */
export function sequenceFailureDecision(
  outcome: Extract<PetDirectiveOutcome, { ok: false }>,
  policy: PetSequenceFailurePolicy = 'abort',
): 'abort' | 'degrade' {
  if (policy !== 'degrade' || outcome.status === 'aborted') return 'abort';
  return TERMINAL_STEP_FAILURES.has(outcome.reason) ? 'abort' : 'degrade';
}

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
  /** 仅存在本地 child activity 树时提供；skipped 也使用同一计划派生 ID。 */
  activityId?: string;
}

export interface PetSequenceDeps {
  execute(action: PetPerformanceAction, signal?: AbortSignal, index?: number): Promise<PetDirectiveOutcome>;
  /** 可选的本地 child activity 注册表；未提供时保持旧 sequence 行为。 */
  activityTree?: DirectiveActivityTree;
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
  /** 子步骤失败策略；缺省保持旧 fail-fast。 */
  failurePolicy?: PetSequenceFailurePolicy;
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
  const localControllers = new Map<number, AbortController>();
  const stepCancelReasons = new Map<number, PetPerformanceRejection>();
  let traceIdleNotified = false;
  const abortChildren = (reason: PetPerformanceRejection) => {
    for (const index of started) {
      if (!terminal.has(index)) stepCancelReasons.set(index, reason);
    }
    deps.activityTree?.abortAll(reason);
    for (const controller of localControllers.values()) controller.abort(reason);
  };
  const notifyTraceIdle = () => {
    // trace idle 仍沿用旧 pending（Promise 退出）语义；child tree 的 openCount
    // 可能包含座椅起身等后续帧资源，不能在此处宣称它们已全部退出。
    if (!finished || pending > 0 || traceIdleNotified) return;
    traceIdleNotified = true;
    deps.onTraceIdle?.();
  };
  const now = deps.now ?? Date.now;
  const failurePolicy = deps.failurePolicy ?? 'abort';
  const degraded: PetDirectiveDegradation[] = [];
  const degradedList = () => [...degraded].sort((left, right) => left.index - right.index);
  let completedSteps = 0;
  let firstDegradedFailure: Extract<PetDirectiveOutcome, { ok: false }> | null = null;
  const emit = (index: number, status: PetSequenceStepStatus, reason?: PetPerformanceRejection) => {
    const item = sequence.items[index];
    if (!item || terminal.has(index)) return;
    if (status !== 'started') terminal.add(index);
    const intent = deps.intentForStep?.(index, item.directive);
    const activityId = deps.activityTree?.activityIdFor(index);
    deps.onStep?.({
      index, atMs: item.atMs, kind: item.directive.kind, status, at: now(),
      ...(reason ? { reason } : {}),
      ...(intent ? { intent } : {}),
      ...(activityId ? { activityId } : {}),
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

  const finish = (outcome: PetDirectiveOutcome, cancelInFlight = false): void => {
    if (finished) return;
    finished = true;
    for (const timer of timers) clearTimer(timer);
    timers.clear();
    skipPending(outcome.ok ? undefined : outcome.reason);
    // 只有首个真实失败需要主动清理兄弟；abort 路径已在 abort() 中传播，
    // 不能在旧代际迟到收尾时再次 abortAll，误伤 beginGeneration 后的新记录。
    if (cancelInFlight && !outcome.ok) abortChildren(outcome.reason);
    // 保持旧时序：父结果先回执；recent/trace idle 仍等 pending 归零。
    let finalOutcome: PetDirectiveOutcome = degraded.length > 0
      ? { ...outcome, degraded: degradedList() }
      : outcome;
    // 全部步骤都失败时不能伪装 completed：保留首个真实失败原因。
    if (finalOutcome.ok && degraded.length > 0 && completedSteps === 0 && firstDegradedFailure) {
      finalOutcome = { ...firstDegradedFailure, degraded: degradedList() };
    }
    resolveDone(finalOutcome);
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
    const child = deps.activityTree?.registerStarted(index);
    const localController = child ? null : new AbortController();
    if (localController) localControllers.set(index, localController);
    const settleChild = () => {
      if (child) deps.activityTree?.markSettled(child);
      localControllers.delete(index);
    };
    emit(index, 'started');
    pending += 1;
    void deps
      .execute(action, child?.signal ?? localController?.signal, index)
      .then((outcome) => {
        pending -= 1;
        const externalReason = aborted?.reason ?? deps.cancelReason?.() ??
          stepCancelReasons.get(index);
        const stepAborted = Boolean(externalReason) || (!outcome.ok && outcome.status === 'aborted');
        const status = stepAborted ? 'aborted' : outcome.ok ? 'completed' : 'failed';
        const reason = externalReason ?? (outcome.ok ? undefined : outcome.reason);
        emit(index, status, reason);
        settleChild();
        if (aborted) {
          maybeDone();
          notifyTraceIdle();
          return;
        }
        if (finished) { notifyTraceIdle(); return; }
        if (!outcome.ok) {
          if (sequenceFailureDecision(outcome, failurePolicy) === 'degrade') {
            firstDegradedFailure ??= outcome;
            degraded.push({ index, kind: action.kind, reason: outcome.reason });
            maybeDone();
            notifyTraceIdle();
            return;
          }
          finish(outcome, true);
          notifyTraceIdle();
          return;
        }
        if (!stepAborted) completedSteps += 1;
        maybeDone();
        notifyTraceIdle();
      })
      .catch(() => {
        pending -= 1;
        const outcome = { ok: false as const, reason: 'unsupported_avatar' as const, detail: '指令执行异常' };
        const cancelReason = aborted?.reason ?? deps.cancelReason?.() ??
          stepCancelReasons.get(index);
        emit(index, cancelReason ? 'aborted' : 'failed', cancelReason ?? outcome.reason);
        settleChild();
        if (aborted) maybeDone();
        else if (finished) { /* 父终态已固定；只更新 idle。 */ }
        else if (sequenceFailureDecision(outcome, failurePolicy) === 'degrade') {
          firstDegradedFailure ??= outcome;
          degraded.push({ index, kind: action.kind, reason: outcome.reason });
          maybeDone();
        } else finish(outcome, true);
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
      // 失败终态可能已固定，但在途 sibling 尚未退出时仍要传播外部取消；
      // finished=true 时 maybeDone 不会再次 finish，因此不会改写已回执的首因。
      if (aborted || (finished && pending === 0)) return;
      aborted = { ok: false, reason, detail, status: 'aborted' };
      abortChildren(reason);
      for (const timer of timers) clearTimer(timer);
      timers.clear();
      skipPending(reason);
      // 已启动的座椅/道具 Promise 可能还要完成起身或卸载；等它们退出再发最终回执。
      maybeDone();
    },
  };
}
