/**
 * v7.71 U5-1：安全门前的授权任务角色反馈契约 mock 类型。
 * 仅定义 run/call/intent/target/activity 关联与“预动作 → 等待授权 → 执行 → 复核 → 结果表达”阶段；
 * 不接真实桌面写路由、input handler 或票据签发，不生成或信任 approved/grantId/ticket。
 */
import { TRUSTED_ARG_FIELDS } from '../../agent/desktop-action';

/** 演出/模型侧提交与可信事件中不得出现的受信任/服务端字段（单一来源，含 v7.10 denylist）。 */
export const TASK_PERFORMANCE_FORGERY_FIELDS = Object.freeze([
  ...TRUSTED_ARG_FIELDS, 'grantRef', 'ticketRef', 'trusted', 'identity', 'decision',
] as const);
export const TASK_PERFORMANCE_MAX_HISTORY = 64;

export const TASK_PERFORMANCE_PHASES = [
  'pre-action', 'awaiting-authorization', 'executing', 'verifying', 'result-expression',
] as const;
export type TaskPerformancePhase = (typeof TASK_PERFORMANCE_PHASES)[number];

export const TASK_PERFORMANCE_TERMINALS = [
  'completed', 'cancelled', 'denied', 'expired', 'failed', 'outcome-unknown',
] as const;
export type TaskPerformanceTerminal = (typeof TASK_PERFORMANCE_TERMINALS)[number];
export type TaskPerformanceStage = TaskPerformancePhase | TaskPerformanceTerminal;

export const TASK_EXECUTION_STATES = [
  'not-started', 'started', 'completed', 'failed', 'cancelled', 'outcome-unknown',
] as const;
export type TaskExecutionState = (typeof TASK_EXECUTION_STATES)[number];

export type TaskPerformanceAuthorization = 'none' | 'approved' | 'denied';
export type TaskPerformanceVerification = 'pending' | 'passed' | 'failed' | 'skipped';
export type TaskPerformanceResolution =
  | 'pending' | 'completed' | 'cancelled' | 'denied' | 'expired' | 'failed' | 'outcome-unknown';

/** 关联契约：run/call 来自 v7.10 可信上下文；intent/activity/target 由编排层绑定。 */
export interface TaskPerformanceAssociation {
  runId: string;
  callId: string;
  intentId: string;
  activityId: string;
  targetId: string;
  observationGeneration: number;
  generation: number;
  stopEpoch: number;
}

export interface TaskPerformanceTransition {
  event: string;
  from: TaskPerformanceStage;
  to: TaskPerformanceStage;
  applied: boolean;
  reason?: string;
}

export interface TaskPerformanceState {
  association: TaskPerformanceAssociation;
  stage: TaskPerformanceStage;
  execution: TaskExecutionState;
  authorization: TaskPerformanceAuthorization;
  verification: TaskPerformanceVerification;
  resolution: TaskPerformanceResolution;
  reason?: string;
  /** 不持有 real ticketId/grantId 明文或可还原凭证；关联仅用服务端不透明 ID。 */
  history: readonly TaskPerformanceTransition[];
}

/** 可信事件身份：必须与当前关联完全一致，旧代际/旧 stopEpoch/旧 call 一律拒绝。 */
export interface TaskPerformanceIdentity {
  runId: string;
  callId: string;
  generation: number;
  stopEpoch: number;
}

/** 仅模拟 v7.10 可信执行链产出的外部结果；演出层无权构造或推进。 */
export type TaskPerformanceTrustedEvent =
  | {
      type: 'authorization';
      trusted: true;
      identity: TaskPerformanceIdentity;
      decision: 'approved' | 'denied';
      reason?: string;
    }
  | {
      type: 'execution-receipt';
      trusted: true;
      identity: TaskPerformanceIdentity;
      status: 'completed' | 'failed' | 'cancelled' | 'outcome_unknown';
      reason?: string;
    }
  | {
      type: 'verification';
      trusted: true;
      identity: TaskPerformanceIdentity;
      ok: boolean;
      readonly: true;
      /** v7.71 U5-2：只读复核超时/未知/缺失时如实落 outcome-unknown（不伪造 passed/failed）。 */
      unresolved?: true;
      reason?: string;
    }
  | {
      type: 'expired';
      trusted: true;
      identity: TaskPerformanceIdentity;
      reason?: string;
    };

export const TASK_CANCEL_SOURCES = [
  'user', 'emergency-stop', 'run-cancel', 'close', 'stage-mutex', 'activity-cancel',
] as const;
export type TaskCancelSource = (typeof TASK_CANCEL_SOURCES)[number];

/** P1-3 停止来源优先级：用户/急停 > 关窗/stage-mutex > run/activity 取消。 */
export const TASK_CANCEL_SOURCE_PRIORITY = Object.freeze({
  user: 3,
  'emergency-stop': 3,
  close: 2,
  'stage-mutex': 2,
  'run-cancel': 1,
  'activity-cancel': 1,
} as const satisfies Record<TaskCancelSource, number>);

export interface TaskPerformanceCancel {
  reason: string;
  runId?: string;
  callId?: string;
  generation?: number;
  /** 高于当前值时视为急停升 epoch；低于当前值视为旧代际拒绝。 */
  stopEpoch?: number;
  source?: TaskCancelSource;
}

export type TaskPerformanceOutcome = 'applied' | 'rejected' | 'noop';

export interface TaskPerformanceStepResult {
  state: TaskPerformanceState;
  outcome: TaskPerformanceOutcome;
  reason?: string;
}

export function isTaskPerformanceTerminal(stage: TaskPerformanceStage): stage is TaskPerformanceTerminal {
  return (TASK_PERFORMANCE_TERMINALS as readonly string[]).includes(stage);
}

/** 最近一次已应用的取消来源（用于 result-expression 非终态阶段防止低优先级停止覆盖高优先级原因）。 */
export function lastTaskCancelSource(history: readonly TaskPerformanceTransition[]): TaskCancelSource | null {
  for (let i = history.length - 1; i >= 0; i -= 1) {
    const event = history[i]!.event;
    if (!event.startsWith('cancel:')) continue;
    const source = event.slice('cancel:'.length) as TaskCancelSource;
    if ((TASK_CANCEL_SOURCES as readonly string[]).includes(source)) return source;
  }
  return null;
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function nonNegativeInteger(value: unknown): value is number {
  return typeof value === 'number' && Number.isInteger(value) && value >= 0;
}

export function validTaskPerformanceAssociation(value: unknown): value is TaskPerformanceAssociation {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return nonEmptyString(record.runId) && nonEmptyString(record.callId) &&
    nonEmptyString(record.intentId) && nonEmptyString(record.activityId) &&
    nonEmptyString(record.targetId) && nonNegativeInteger(record.observationGeneration) &&
    nonNegativeInteger(record.generation) && nonNegativeInteger(record.stopEpoch);
}

export function identityFromAssociation(association: TaskPerformanceAssociation): TaskPerformanceIdentity {
  return {
    runId: association.runId,
    callId: association.callId,
    generation: association.generation,
    stopEpoch: association.stopEpoch,
  };
}

export function validTrustedIdentity(value: unknown): value is TaskPerformanceIdentity {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  return nonEmptyString(record.runId) && nonEmptyString(record.callId) &&
    nonNegativeInteger(record.generation) && nonNegativeInteger(record.stopEpoch);
}
