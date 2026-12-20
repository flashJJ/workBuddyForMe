/**
 * v7.71 U5-1：授权任务角色反馈端到端模拟与统一回执映射（纯契约 mock）。
 * sideEffects 恒为 0：不写桌面、不分发输入、不签发 grant/ticket。
 */
import type { ExecutionReceipt, ExecutionStatus, PerformanceIntent } from '../intent';
import {
  applyPerformanceReport,
  applyTrustedEvent,
  cancelTaskPerformance,
  createTaskPerformanceState,
} from './machine';
import {
  checkTaskPerformanceSubmission,
  createTaskPreActionIntent,
  createTaskResultExpressionIntent,
  validIntentContext,
  type TaskIntentContext,
} from './mock';
import {
  isTaskPerformanceTerminal,
  validTaskPerformanceAssociation,
  type TaskPerformanceAssociation,
  type TaskPerformanceCancel,
  type TaskPerformanceState,
  type TaskPerformanceTerminal,
} from './types';

/** 将 mock 状态映射为既有统一回执：未执行/取消/失败绝不写成 completed。 */
export function toTaskExecutionReceipt(
  state: TaskPerformanceState,
  intent?: PerformanceIntent,
): ExecutionReceipt {
  let status: ExecutionStatus;
  let reason: string | undefined;
  if (isTaskPerformanceTerminal(state.stage)) {
    switch (state.stage) {
      case 'completed':
        status = 'completed';
        break;
      case 'cancelled':
        status = 'aborted';
        reason = state.reason ?? 'cancelled';
        break;
      case 'denied':
        status = 'rejected';
        reason = state.reason ?? 'authorization-denied';
        break;
      case 'expired':
        status = 'rejected';
        reason = state.reason ?? 'authorization-expired';
        break;
      case 'failed':
        status = 'failed';
        reason = state.reason ?? 'failed';
        break;
      case 'outcome-unknown':
        status = 'outcome_unknown';
        reason = state.reason ?? 'execution-outcome-unknown';
        break;
    }
  } else if (state.stage === 'pre-action' || state.stage === 'awaiting-authorization') {
    status = 'accepted';
  } else {
    status = 'started';
  }
  return {
    intentId: intent?.intentId ?? state.association.intentId,
    activityId: state.association.activityId,
    requestId: state.association.callId,
    status,
    ...(reason ? { reason } : {}),
    generation: state.association.generation,
  };
}

export interface TaskPerformanceMockSideEffects {
  readonly desktopWrites: 0;
  readonly inputDispatches: 0;
  readonly ticketsIssued: 0;
  readonly grantsIssued: 0;
}

export const TASK_PERFORMANCE_MOCK_SIDE_EFFECTS: TaskPerformanceMockSideEffects = Object.freeze({
  desktopWrites: 0, inputDispatches: 0, ticketsIssued: 0, grantsIssued: 0,
});

export interface TaskPerformanceMockScenario {
  association: TaskPerformanceAssociation;
  context: TaskIntentContext;
  /** 演出/模型侧提交；可含伪造字段，由 mock 拒绝。 */
  submission?: unknown;
  /** 模拟 v7.10 可信链事件（authorization/execution-receipt/verification/expired）。 */
  trustedEvents?: readonly unknown[];
  cancel?: TaskPerformanceCancel;
  /** 默认 true：进入 result-expression 后自动生成结果表达意图并提交完成报告。 */
  expressResult?: boolean;
}

export interface TaskPerformanceMockResult {
  ok: boolean;
  reason?: string;
  forgedFields: string[];
  state: TaskPerformanceState | null;
  intents: PerformanceIntent[];
  receipts: ExecutionReceipt[];
  sideEffects: TaskPerformanceMockSideEffects;
}

function finalOutcomeOf(state: TaskPerformanceState): TaskPerformanceTerminal {
  if (state.resolution !== 'pending') return state.resolution;
  return state.execution === 'completed' && state.verification === 'passed' ? 'completed' : 'failed';
}

/** 端到端模拟：预动作 → 等待授权 → 执行 → 复核 → 结果表达；无任何真实写/票据副作用。 */
export function simulateTaskPerformance(scenario: TaskPerformanceMockScenario): TaskPerformanceMockResult {
  const sideEffects: TaskPerformanceMockSideEffects = { ...TASK_PERFORMANCE_MOCK_SIDE_EFFECTS };
  if (!scenario || typeof scenario !== 'object' ||
      !validTaskPerformanceAssociation(scenario.association) ||
      !validIntentContext(scenario.context)) {
    return {
      ok: false, reason: 'invalid-association', forgedFields: [], state: null,
      intents: [], receipts: [], sideEffects,
    };
  }
  const association: TaskPerformanceAssociation = { ...scenario.association };
  let state = createTaskPerformanceState(association);
  const intents: PerformanceIntent[] = [];
  const receipts: ExecutionReceipt[] = [];
  const fail = (reason: string, forgedFields: string[] = []): TaskPerformanceMockResult => ({
    ok: false, reason, forgedFields, state, intents, receipts, sideEffects,
  });

  let cleanedPayload: Record<string, unknown> = {};
  if (scenario.submission !== undefined) {
    const check = checkTaskPerformanceSubmission(scenario.submission);
    if (!check.accepted) return fail(check.reason ?? 'invalid-submission', check.forgedFields);
    if ((scenario.submission as Record<string, unknown>).kind !== 'pre-action') {
      return fail('submission-kind-mismatch');
    }
    cleanedPayload = check.cleaned;
  }
  const preIntent = createTaskPreActionIntent(association, scenario.context, cleanedPayload);
  if (!preIntent) return fail('invalid-association');
  intents.push(preIntent);
  const preReport = applyPerformanceReport(state, { type: 'pre-action-finished' });
  if (preReport.outcome !== 'applied') return fail(preReport.reason ?? 'report-rejected');
  state = preReport.state;
  receipts.push(toTaskExecutionReceipt(state, preIntent));

  if (Array.isArray(scenario.trustedEvents)) {
    for (const event of scenario.trustedEvents) {
      const step = applyTrustedEvent(state, event);
      if (step.outcome !== 'applied') return fail(`trusted-event-rejected:${step.reason ?? 'unknown'}`);
      state = step.state;
    }
  }
  if (scenario.cancel) {
    const step = cancelTaskPerformance(state, scenario.cancel);
    if (step.outcome !== 'applied') return fail(`cancel-rejected:${step.reason ?? 'unknown'}`);
    state = step.state;
  }
  if (state.stage === 'result-expression' && scenario.expressResult !== false) {
    const resultIntent = createTaskResultExpressionIntent(
      association, scenario.context, finalOutcomeOf(state),
    );
    if (!resultIntent) return fail('result-intent-rejected');
    intents.push(resultIntent);
    const step = applyPerformanceReport(state, { type: 'result-expressed' });
    if (step.outcome !== 'applied') return fail(step.reason ?? 'result-report-rejected');
    state = step.state;
    receipts.push(toTaskExecutionReceipt(state, resultIntent));
  }
  return { ok: true, forgedFields: [], state, intents, receipts, sideEffects };
}
