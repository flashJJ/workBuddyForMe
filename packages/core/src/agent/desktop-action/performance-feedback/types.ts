/**
 * v7.71 U5-2：v7.10 可信生命周期 → 授权任务角色反馈编排契约。
 * 演出层只消费服务端构造的 Intent（gaze/face 或 subtitle/face），
 * 不接触执行器/票据/授权/输入队列；此处类型均为结构视图，不依赖执行链实现，避免循环依赖。
 */
import type {
  PerformanceIntent,
  TaskCancelSource,
  TaskPerformanceState,
} from '@wbfm/shared/schemas';

export interface TaskPerformanceFeedbackPort {
  emit(intent: PerformanceIntent): void | Promise<void>;
  cancel?(intentId: string): void | Promise<void>;
}

export type TaskPerformanceRecordOutcome =
  | 'succeeded'
  | 'failed'
  | 'outcome_unknown'
  | 'denied'
  | 'unavailable'
  | 'cancelled';

export interface TaskPerformanceRecordView {
  outcome: TaskPerformanceRecordOutcome;
  grantState: string | null;
  dispatched: boolean;
  guardErrorCode?: string;
}

export interface TaskPerformanceVerificationView {
  status: 'matched' | 'mismatch' | 'timeout' | 'unknown';
  reasonCode: string;
}

export interface TaskPerformanceRequestView {
  runId: string;
  callId: string;
  target: { targetId: string; generation: number };
}

export interface TaskPerformanceGateView {
  actionRequest: TaskPerformanceRequestView;
}

export interface TaskPerformanceScopeView {
  runId: string;
  runGeneration: number;
  stopEpoch: number;
}

export interface TaskPerformanceRunStateView {
  stopped: boolean;
  stopEpoch: number;
  runGeneration: number;
}

export interface TaskPerformanceRunStopEvent {
  runId: string;
  runGeneration: number;
  stopEpoch: number;
  reason: 'run_stopped' | 'stop_all';
  source: TaskCancelSource;
}

export interface TaskPerformanceRunControlView {
  get?(runId: string): TaskPerformanceRunStateView | null;
  registerStopListener?(listener: (event: TaskPerformanceRunStopEvent) => void): () => void;
}

export interface TaskPerformanceBeginInput {
  gate: TaskPerformanceGateView;
  scope: TaskPerformanceScopeView;
  /** 仅存在真实受信 dispatch 时允许预动作/结果表达，避免虚假指示。 */
  hasDispatch: boolean;
}

export interface TaskPerformanceCancelOptions {
  source: TaskCancelSource;
  reason: string;
  runGeneration?: number;
  /** 仅来自 runControl 的 stopEpoch；缺省沿用关联已绑定的服务端 epoch。 */
  stopEpoch?: number;
}

export interface TaskPerformanceHandle {
  readonly runId: string;
  readonly callId: string;
  readonly intentId: string;
  readonly activityId: string;
  /** 审计用最小关联后缀（仅服务端不透明 ID，不含 ticketId/grantId/明文）。 */
  readonly auditSuffix: string;
  /** 进入受控执行尝试（尚未返回记录）；此后取消不得再声称未执行。 */
  beginAttempt(): void;
  /** 真实记录已 dispatch 且进入只读复核窗口（execution=completed）；此后取消保持 outcome-unknown。 */
  beginVerifying(record: TaskPerformanceRecordView): void;
  complete(
    record: TaskPerformanceRecordView,
    verification: TaskPerformanceVerificationView | null,
  ): void;
  cancel(options: TaskPerformanceCancelOptions): void;
  snapshot(): TaskPerformanceState | null;
}

export interface TaskPerformanceOrchestratorOptions {
  port?: TaskPerformanceFeedbackPort | null;
  runControl?: TaskPerformanceRunControlView | null;
  now?: () => number;
  generateId?: () => string;
  /** 终态诊断快照上限（仅脱敏状态，不落盘、不含票据/授权引用）。 */
  maxTerminalSnapshots?: number;
  /** 活动会话 TTL 定时清扫间隔（毫秒，默认 60_000；unref，活动表清空或 dispose 即停止）。 */
  pruneIntervalMs?: number;
}

export interface TaskPerformanceFeedbackOrchestrator {
  begin(input: TaskPerformanceBeginInput): TaskPerformanceHandle | null;
  stopRun(runId: string, options: TaskPerformanceCancelOptions): number;
  stopAll(options: TaskPerformanceCancelOptions): number;
  attachRunControl(registry: TaskPerformanceRunControlView): () => void;
  activeCount(): number;
  terminalSnapshots(): readonly TaskPerformanceState[];
  dispose(): void;
}
