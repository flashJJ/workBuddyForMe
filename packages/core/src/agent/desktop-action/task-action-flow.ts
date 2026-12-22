import {
  DEFAULT_ACTION_INDICATOR_WINDOW_MS,
  createPetTaskActionIndicator,
  indicateBeforeDesktopAction,
  waitForActionIndicatorWindow,
} from './action-indicator';
import { executeGatedDesktopAction } from './gated-desktop-execution';
import type {
  DesktopActionExecutionRecord,
  DesktopActionLifecycleReport,
  DesktopActionVerification,
  TaskActionIndicatorOutcome,
} from './types';
import {
  appendAudit,
  cancelledReport,
  runVerificationOnce,
  type RunDesktopActionLifecycleInput,
} from './execution/action-lifecycle-support';
export type { RunDesktopActionLifecycleInput };


/** 验证失败后的有界只读复验等待窗口（毫秒）；不重放写操作 */
export const DEFAULT_RECOVERY_WINDOW_MS = 150;

/**
 * 桌面动作生命周期（TaskLoop/chat/flow 共用）：
 * 动作前提示+可取消窗口 → 受控执行 → 执行后只读验证（失败一次有界只读复验）→ 如实分账。
 * 任何验证失败/超时/未知都不得自动重放写操作。
 */
export async function runDesktopActionLifecycle(
  input: RunDesktopActionLifecycleInput,
): Promise<DesktopActionLifecycleReport> {
  const runtime = input.runtime ?? null;
  const request = input.gate.actionRequest;
  const scope = input.scope;
  const nowFn = input.now ?? runtime?.now ?? Date.now;
  const targetSummary = input.gate.targetSummary ?? request.target.targetId;
  const indicatorWindowMs =
    input.indicatorWindowMs ??
    runtime?.indicatorWindowMs ??
    DEFAULT_ACTION_INDICATOR_WINDOW_MS;

  // v7.71 U5-2：仅存在真实受信 dispatch 时开启角色反馈会话（预动作同步发出、不阻塞、不改变安全判定）
  const perf = runtime?.dispatch && runtime.performance
    ? runtime.performance.begin({ gate: input.gate, scope, hasDispatch: true })
    : null;
  // 仅当存在真实受信 dispatch 时才展示动作前提示，避免对必然不可用的动作制造虚假指示
  const indicator = runtime?.dispatch
    ? runtime.indicator ?? (input.deps.pet ? createPetTaskActionIndicator(input.deps) : undefined)
    : undefined;
  let indicatorOutcome: TaskActionIndicatorOutcome;
  if (indicator) {
    indicatorOutcome = await indicateBeforeDesktopAction({
      indicator,
      meta: input.gate,
      runId: scope.runId,
      callId: request.callId,
      windowMs: indicatorWindowMs,
      ...(input.signal ? { signal: input.signal } : {}),
      ...(scope.isStopped ? { isStopped: scope.isStopped } : {}),
    });
    if (indicatorOutcome.cancelled) {
      return cancelledReport(input, indicatorOutcome, indicatorOutcome.reason ?? 'STOP_SIGNAL', perf);
    }
  } else {
    indicatorOutcome = {
      shown: false,
      cancelled: false,
      reason: runtime?.dispatch ? 'NO_INDICATOR' : 'DISPATCH_UNAVAILABLE',
      windowMs: 0,
    };
  }
  if (input.signal?.aborted || scope.isStopped?.()) {
    return cancelledReport(input, indicatorOutcome, 'STOP_SIGNAL', perf);
  }

  perf?.beginAttempt();
  let record: DesktopActionExecutionRecord;
  try {
    record = await executeGatedDesktopAction({
    entry: input.entry,
    tool: input.tool,
    rawArgs: input.rawArgs,
    toolCtx: input.toolCtx,
    gate: input.gate,
    scope,
    runtime,
    ...(input.timeoutMs !== undefined ? { timeoutMs: input.timeoutMs } : {}),
    ...(input.signal ? { signal: input.signal } : {}),
    ...(input.now ? { now: input.now } : {}),
  });
  } catch (error) {
    perf?.cancel({ source: 'run-cancel', reason: 'execution-error' });
    throw error;
  }

  const auditOutcome = `target:${request.target.targetId};generation:${request.target.generation};route:${record.route}${perf?.auditSuffix ?? ''}`;
  if (record.outcome === 'denied' || record.outcome === 'unavailable') {
    appendAudit(input.deps, 'policy_denied', scope.runId, request.action.toolName, {
      decision: 'deny',
      reasonCode: record.guardErrorCode ?? record.outcome,
      outcome: auditOutcome,
    });
  } else if (record.outcome === 'outcome_unknown') {
    appendAudit(input.deps, 'action_outcome_unknown', scope.runId, request.action.toolName, {
      reasonCode: 'DISPATCH_RESULT_UNKNOWN',
      outcome: `attempt:${record.attemptId};${auditOutcome}`,
    });
  }

  let verification: DesktopActionVerification | null = null;
  let finalResult = record.result;
  let recoveryConsumed = input.recoveryUsed;
  const verifier = runtime?.verifier;
  if (record.dispatched && record.result.ok && verifier) {
    perf?.beginVerifying(record);
    verification = await runVerificationOnce(input, verifier, record, nowFn);
    if (verification.status === 'mismatch' && input.remainingSteps > 1 && !input.recoveryUsed) {
      // 一次有界恢复：仅在剩余步数允许时做只读复验，绝不重新执行写操作
      const delay = Math.max(0, runtime?.recoveryWindowMs ?? DEFAULT_RECOVERY_WINDOW_MS);
      const waited = await waitForActionIndicatorWindow({
        windowMs: delay,
        ...(input.signal ? { signal: input.signal } : {}),
        ...(scope.isStopped ? { isStopped: scope.isStopped } : {}),
      });
      recoveryConsumed = true;
      if (!waited.cancelled) {
        const second = await runVerificationOnce(input, verifier, record, nowFn);
        verification = {
          ...second,
          recoveryAttempted: true,
          ...(second.status === 'matched' ? { recoveredBy: 'BOUNDED_READONLY_REVERIFY' } : {}),
        };
      }
    }
    if (verification.status === 'mismatch') {
      finalResult = {
        ...record.result,
        ok: false,
        output: `${record.result.output}\n执行后验证未通过（${verification.reasonCode}），不会自动重试写操作。`,
        summary: `验证未通过：${verification.reasonCode}`,
      };
      record.outcome = 'failed';
      record.result = finalResult;
    } else if (verification.status === 'timeout' || verification.status === 'unknown') {
      const label = verification.status === 'timeout' ? '超时' : '结果未知';
      finalResult = {
        ...record.result,
        ok: false,
        output: `${record.result.output}\n执行后验证${label}（${verification.reasonCode}），结果未知且不得自动重试。`,
        summary: verification.status === 'timeout' ? '执行后验证超时，结果未知' : '执行后结果未知',
        outcomeUnknown: true,
      };
      record.outcome = 'outcome_unknown';
      record.result = finalResult;
      appendAudit(input.deps, 'action_outcome_unknown', scope.runId, request.action.toolName, {
        reasonCode: `POST_VERIFY_${verification.status.toUpperCase()}`,
        outcome: `attempt:${record.attemptId};${auditOutcome}`,
      });
    }
  }

  // v7.71 U5-2：在 verification 归类之后完成角色反馈（结果只来自可信记录与只读复核，发送失败不改写执行事实）
  perf?.complete(record, verification);
  return {
    entry: input.entry,
    record,
    targetSummary,
    indicator: indicatorOutcome,
    verification,
    recoveryConsumed,
    result: finalResult,
  };
}
