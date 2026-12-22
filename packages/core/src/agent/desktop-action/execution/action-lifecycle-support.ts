/** 桌面动作生命周期辅助：审计/取消报告/只读验证（批次 20 从 task-action-flow.ts 外提，守 260 行预警） */
import type { ServiceDeps } from '../../../services/base/deps';
import type { Tool, ToolContext, ToolResult } from '../../../tools/types';
import type { ToolEntryId } from '../../../tools/guard/entry-matrix';
import type { TaskPerformanceHandle } from '../performance-feedback/types';
import type {
  DesktopActionExecutionRecord,
  DesktopActionGateMeta,
  DesktopActionLifecycleReport,
  DesktopActionRunScope,
  DesktopActionRuntime,
  DesktopActionVerification,
  TaskActionIndicatorOutcome,
} from '../types';

export interface RunDesktopActionLifecycleInput {
  deps: ServiceDeps;
  entry: ToolEntryId;
  tool: Tool;
  rawArgs: unknown;
  toolCtx: ToolContext;
  gate: DesktopActionGateMeta;
  scope: DesktopActionRunScope;
  runtime?: DesktopActionRuntime | null;
  timeoutMs?: number;
  signal?: AbortSignal;
  indicatorWindowMs?: number;
  recoveryWindowMs?: number;
  /** 剩余可用步数（含恢复只读复验；写操作不自动重试） */
  remainingSteps: number;
  recoveryUsed: boolean;
  now?: () => number;
}

export function appendAudit(
  deps: ServiceDeps,
  kind: 'policy_denied' | 'action_ticket_cancelled' | 'action_outcome_unknown',
  runId: string,
  toolName: string,
  fields: {
    decision?: 'deny';
    reasonCode: string;
    outcome: string;
  },
): void {
  try {
    deps.audit?.safeAppend({
      kind,
      actor: 'agent',
      runId,
      tool: toolName,
      ...fields,
    });
  } catch {
    // 审计失败不阻断动作收尾
  }
}

export function cancelledReport(
  input: RunDesktopActionLifecycleInput,
  indicator: TaskActionIndicatorOutcome,
  reason: string,
  perf: TaskPerformanceHandle | null,
): DesktopActionLifecycleReport {
  const request = input.gate.actionRequest;
  const targetSummary = input.gate.targetSummary ?? request.target.targetId;
  perf?.cancel({ source: 'run-cancel', reason });
  const result: ToolResult = {
    ok: false,
    output: '桌面动作已取消：收到停止信号，未执行任何写操作。',
    summary: '已取消（未执行）',
  };
  const record: DesktopActionExecutionRecord = {
    actionRequest: request,
    targetSummary,
    policyDecision: input.gate.actionPolicyDecision,
    approval: input.scope.approval ?? input.gate.actionApproval ?? null,
    attemptId: '',
    grantId: '',
    route: input.gate.normalizedRoute ?? '',
    grantState: null,
    dispatched: false,
    outcome: 'cancelled',
    result,
    normalizedArgsHash: request.action.argsHash,
    observationGeneration: request.target.generation,
    runGeneration: input.scope.runGeneration,
    stopEpoch: input.scope.stopEpoch,
  };
  appendAudit(input.deps, 'action_ticket_cancelled', input.scope.runId, request.action.toolName, {
    decision: 'deny',
    reasonCode: reason,
    outcome: `phase:indicator_window;target:${request.target.targetId};generation:${request.target.generation}${perf?.auditSuffix ?? ''}`,
  });
  return {
    entry: input.entry,
    record,
    targetSummary,
    indicator,
    verification: null,
    recoveryConsumed: input.recoveryUsed,
    result,
  };
}

export async function runVerificationOnce(
  input: RunDesktopActionLifecycleInput,
  verifier: NonNullable<DesktopActionRuntime['verifier']>,
  record: DesktopActionExecutionRecord,
  nowFn: () => number,
): Promise<DesktopActionVerification> {
  try {
    return await verifier({
      actionRequest: record.actionRequest,
      normalizedArgs: input.gate.normalizedArgs ?? {},
      result: record.result,
      now: nowFn(),
      ...(input.signal ? { signal: input.signal } : {}),
    });
  } catch {
    return { status: 'unknown', reasonCode: 'VERIFIER_ERROR' };
  }
}
