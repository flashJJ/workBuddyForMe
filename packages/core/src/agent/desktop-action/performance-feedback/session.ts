/**
 * v7.71 U5-2：单次授权任务动作的角色反馈会话。
 * 只把进程内真实 v7.10 生命周期对象经映射函数转换为 U5-1 可信事件；
 * 仅向端口发出 gaze/face（预动作）或 subtitle/face（结果表达）Intent，不接触任何写能力。
 */
import { createHash } from 'node:crypto';
import {
  TASK_CANCEL_SOURCES,
  applyPerformanceReport,
  applyTrustedEvent,
  cancelTaskPerformance,
  createTaskPreActionIntent,
  createTaskPerformanceState,
  createTaskResultExpressionIntent,
  identityFromAssociation,
  isTaskPerformanceTerminal,
  type PerformanceIntent,
  type TaskIntentContext,
  type TaskPerformanceAssociation,
  type TaskPerformanceState,
} from '@wbfm/shared/schemas';
import { buildTrustedEvent } from './events';
import { mapDesktopLifecycleToPerformancePlan, safePerformanceReason } from './mapping';
import { closeVerifyingStage } from './verifying';
import type {
  TaskPerformanceCancelOptions,
  TaskPerformanceFeedbackPort,
  TaskPerformanceHandle,
  TaskPerformanceRecordView,
  TaskPerformanceVerificationView,
} from './types';

function cloneState(state: TaskPerformanceState): TaskPerformanceState {
  return JSON.parse(JSON.stringify(state)) as TaskPerformanceState;
}

export interface CreateTaskPerformanceSessionInput {
  association: TaskPerformanceAssociation;
  context: TaskIntentContext;
  port: TaskPerformanceFeedbackPort | null;
  onFinalize: () => void;
}

export class TaskPerformanceSession implements TaskPerformanceHandle {
  readonly runId: string;
  readonly callId: string;
  readonly intentId: string;
  readonly activityId: string;
  readonly auditSuffix: string;
  private readonly association: TaskPerformanceAssociation;
  private readonly context: TaskIntentContext;
  private readonly port: TaskPerformanceFeedbackPort | null;
  private readonly onFinalize: () => void;
  private state: TaskPerformanceState;
  private finished = false;
  private attempting = false;
  private resultEmitted = false;
  private preIntentId: string | null = null;
  private preIntentCancelled = false;

  constructor(input: CreateTaskPerformanceSessionInput) {
    this.association = { ...input.association };
    this.context = { ...input.context };
    this.port = input.port;
    this.onFinalize = input.onFinalize;
    this.runId = this.association.runId;
    this.callId = this.association.callId;
    this.intentId = this.association.intentId;
    this.activityId = this.association.activityId;
    const callRef = createHash('sha256').update(this.association.callId).digest('hex').slice(0, 8);
    this.auditSuffix =
      `;perfIntent:${this.association.intentId};perfActivity:${this.association.activityId};perfCall:${callRef}`;
    this.state = createTaskPerformanceState(this.association);
  }

  /** 预动作：先推进到等待授权，再同步发出 gaze/face Intent（不阻塞、不参与安全判定）。 */
  preAction(): void {
    if (this.finished || this.state.stage !== 'pre-action') return;
    const report = applyPerformanceReport(this.state, { type: 'pre-action-finished' });
    if (report.outcome !== 'applied') {
      this.finishSilently();
      return;
    }
    this.state = report.state;
    const intent = createTaskPreActionIntent(this.association, this.context, {
      lookAt: this.association.targetId,
    });
    if (!intent) return;
    this.preIntentId = intent.intentId;
    this.emitIntent(intent);
  }

  /** 进入执行尝试：之后即使尚未收到记录，停止也不能声称未执行。 */
  beginAttempt(): void {
    if (this.finished) return;
    this.attempting = true;
  }

  /** 只读复核窗口开始：依据真实 dispatched+succeeded 记录推进到 verifying（execution=completed）。 */
  beginVerifying(record: TaskPerformanceRecordView): void {
    if (this.finished || this.state.stage !== 'awaiting-authorization') return;
    if (!record.dispatched || record.outcome !== 'succeeded') return;
    const approved = applyTrustedEvent(
      this.state,
      buildTrustedEvent(identityFromAssociation(this.state.association), {
        type: 'authorization',
        decision: 'approved',
      }),
    );
    if (approved.outcome !== 'applied') return;
    const completed = applyTrustedEvent(
      approved.state,
      buildTrustedEvent(identityFromAssociation(approved.state.association), {
        type: 'execution-receipt',
        status: 'completed',
      }),
    );
    if (completed.outcome === 'applied') this.state = completed.state;
  }

  /** 生命周期结束：按 P1-5 映射推进可信事件并派生结果表达；发送失败不改写执行事实。 */
  complete(
    record: TaskPerformanceRecordView,
    verification: TaskPerformanceVerificationView | null,
  ): void {
    if (this.finished) return;
    if (this.state.stage === 'verifying') {
      this.completeVerifying(record, verification);
      return;
    }
    const plan = mapDesktopLifecycleToPerformancePlan({ record, verification });
    if (plan.kind === 'cancel') {
      this.cancel({ source: 'run-cancel', reason: plan.reason });
      return;
    }
    const identity = identityFromAssociation(this.state.association);
    for (const event of plan.events) {
      const step = applyTrustedEvent(this.state, buildTrustedEvent(identity, event));
      if (step.outcome !== 'applied') break;
      this.state = step.state;
    }
    if (this.state.stage === 'result-expression') {
      this.finalize();
      return;
    }
    this.finishSilently();
  }

  /** verifying 阶段收尾：仅 succeeded + grantState=succeeded + matched 为 completed。 */
  private completeVerifying(
    record: TaskPerformanceRecordView,
    verification: TaskPerformanceVerificationView | null,
  ): void {
    const step = closeVerifyingStage(this.state, record, verification);
    if (step.outcome === 'applied') this.state = step.state;
    if (this.state.stage === 'result-expression') {
      this.finalize();
      return;
    }
    this.finishSilently();
  }

  /** 取消/急停：仅未执行可 cancelled；已尝试执行/复核中一律 outcome-unknown 并保留 execution 原值。 */
  cancel(options: TaskPerformanceCancelOptions): void {
    if (this.finished) return;
    if (!(TASK_CANCEL_SOURCES as readonly string[]).includes(options.source)) return;
    if (
      options.runGeneration !== undefined &&
      options.runGeneration !== this.association.generation
    ) {
      return;
    }
    if (this.state.stage === 'result-expression') {
      this.finalize();
      return;
    }
    if (isTaskPerformanceTerminal(this.state.stage)) {
      this.finishSilently();
      return;
    }
    if (this.state.stage === 'awaiting-authorization' && this.attempting) {
      // 已开始执行尝试但尚未拿到记录：先进入 executing(started)，取消只能如实落 outcome-unknown。
      const approved = applyTrustedEvent(
        this.state,
        buildTrustedEvent(identityFromAssociation(this.state.association), {
          type: 'authorization',
          decision: 'approved',
        }),
      );
      if (approved.outcome === 'applied') this.state = approved.state;
    }
    const step = cancelTaskPerformance(this.state, {
      reason: safePerformanceReason(options.reason, 'cancelled'),
      source: options.source,
      runId: this.association.runId,
      callId: this.association.callId,
      generation: this.association.generation,
      ...(options.stopEpoch !== undefined ? { stopEpoch: options.stopEpoch } : {}),
    });
    if (step.outcome !== 'applied') {
      this.finishSilently();
      return;
    }
    this.state = step.state;
    this.cancelPreIntent();
    if (this.state.stage === 'result-expression') {
      this.finalize();
      return;
    }
    this.finishSilently();
  }

  snapshot(): TaskPerformanceState | null {
    return cloneState(this.state);
  }

  private finalize(): void {
    if (this.finished) return;
    if (!this.resultEmitted) {
      this.resultEmitted = true;
      const intent = createTaskResultExpressionIntent(
        this.state.association,
        this.context,
        this.state,
      );
      if (intent) this.emitIntent(intent);
    }
    const report = applyPerformanceReport(this.state, { type: 'result-expressed' });
    if (report.outcome === 'applied') this.state = report.state;
    this.finishSilently();
  }

  private cancelPreIntent(): void {
    if (!this.preIntentId || this.preIntentCancelled) return;
    this.preIntentCancelled = true;
    const cancel = this.port?.cancel;
    if (!cancel) return;
    try {
      const pending = cancel.call(this.port, this.preIntentId);
      if (pending && typeof (pending as Promise<void>).then === 'function') {
        void (pending as Promise<void>).catch(() => { /* 取消预动作失败不影响停止结论 */ });
      }
    } catch {
      // 取消预动作失败不影响停止结论
    }
  }

  private emitIntent(intent: PerformanceIntent): void {
    if (!this.port) return;
    try {
      const pending = this.port.emit(intent);
      if (pending && typeof (pending as Promise<void>).then === 'function') {
        void (pending as Promise<void>).catch(() => { /* 结果表达/预动作发送失败不改写执行事实 */ });
      }
    } catch {
      // 结果表达/预动作发送失败不改写执行事实
    }
  }

  private finishSilently(): void {
    if (this.finished) return;
    this.finished = true;
    this.onFinalize();
  }
}
