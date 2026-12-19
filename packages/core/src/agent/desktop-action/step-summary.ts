import type { ActionPolicyDecision, ActionRequest } from '@wbfm/shared/schemas';
import type { AttemptGrantState } from '../../services/action-tickets/index';
import type { ActionApproval } from '../../tools/guard/action-context';
import type {
  DesktopActionLifecycleReport,
  DesktopActionOutcome,
  DesktopActionVerification,
  TaskActionIndicatorOutcome,
} from './types';

/**
 * v7.10 Task 4：落库到 task step resultJson 的桌面动作摘要。
 * 只保留可审计字段（ActionRequest/策略结论/审批/代际/结果/验证），绝不包含 ticketId 明文。
 */
export interface DesktopActionStepSummary {
  actionRequest: ActionRequest;
  targetSummary: string;
  policyDecision: Pick<
    ActionPolicyDecision,
    'decision' | 'reasonCode' | 'risk' | 'policyHash' | 'requiresExecutionChain' | 'skipsHitl'
  >;
  approval: ActionApproval | null;
  attemptId: string;
  route: string;
  grantState: AttemptGrantState | null;
  guardErrorCode?: string;
  dispatched: boolean;
  outcome: DesktopActionOutcome;
  observationGeneration: number;
  runGeneration: number;
  stopEpoch: number;
  indicator: TaskActionIndicatorOutcome;
  verification: DesktopActionVerification | null;
  recoveryConsumed: boolean;
}

export function buildDesktopActionStepSummary(
  report: DesktopActionLifecycleReport,
): DesktopActionStepSummary {
  const record = report.record;
  return {
    actionRequest: record.actionRequest,
    targetSummary: report.targetSummary,
    policyDecision: {
      decision: record.policyDecision.decision,
      reasonCode: record.policyDecision.reasonCode,
      risk: record.policyDecision.risk,
      policyHash: record.policyDecision.policyHash,
      requiresExecutionChain: record.policyDecision.requiresExecutionChain,
      skipsHitl: record.policyDecision.skipsHitl,
    },
    approval: record.approval,
    attemptId: record.attemptId,
    route: record.route,
    grantState: record.grantState,
    ...(record.guardErrorCode ? { guardErrorCode: record.guardErrorCode } : {}),
    dispatched: record.dispatched,
    outcome: record.outcome,
    observationGeneration: record.observationGeneration,
    runGeneration: record.runGeneration,
    stopEpoch: record.stopEpoch,
    indicator: report.indicator,
    verification: report.verification,
    recoveryConsumed: report.recoveryConsumed,
  };
}
