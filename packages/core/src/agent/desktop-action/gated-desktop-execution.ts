import { randomUUID } from 'node:crypto';
import type { Tool, ToolContext, ToolResult } from '../../tools/types';
import type { ToolEntryId } from '../../tools/guard/entry-matrix';
import { buildServerActionContext } from '../../tools/guard/action-context-builder';
import type { ActionContext } from '../../tools/guard/action-context';
import {
  executeEntryToolCall,
  type EntryToolErrorCode,
} from '../../tools/tool-executor';
import {
  cancelIfPending,
  createGuardedDispatchWrapper,
  expiryOf,
  outcomeForGuardCode,
  toolFailure,
  validateDesktopActionArgs,
} from './execution-support';
import type { DesktopRunStateProvider } from '../../tools/guard/desktop-execution-authorizer';
import type {
  DesktopActionExecutionRecord,
  DesktopActionGateMeta,
  DesktopActionRunScope,
  DesktopActionRuntime,
} from './types';

/**
 * v7.10 Task 4：受控桌面动作执行（所有入口共用）。
 * 顺序：规范化复核 → AttemptGrant prepared→approved → 服务端 ActionContext →
 * 唯一 GuardedToolExecutor（authorizeDesktopExecution + 受信 dispatch）→ 结果归类。
 * 不消费 RouteTicket、不接触 ticketId 明文；dispatch 缺失/异常一律失败关闭或 outcome_unknown。
 */

export interface ExecuteGatedDesktopActionInput {
  entry: ToolEntryId;
  tool: Tool;
  rawArgs: unknown;
  toolCtx: ToolContext;
  gate: DesktopActionGateMeta;
  scope: DesktopActionRunScope;
  runtime?: DesktopActionRuntime | null;
  timeoutMs?: number;
  signal?: AbortSignal;
  now?: () => number;
}

export async function executeGatedDesktopAction(
  input: ExecuteGatedDesktopActionInput,
): Promise<DesktopActionExecutionRecord> {
  const { gate, scope, runtime } = input;
  const toolName = gate.actionRequest.action.toolName;
  const request = gate.actionRequest;
  const nowFn = input.now ?? runtime?.now ?? Date.now;
  const now = nowFn();
  const policyHash = request.policyHash ?? gate.actionPolicyDecision.policyHash;
  const policyVersion = request.policyVersion ?? gate.actionPolicyDecision.policyVersion;
  const base = (
    overrides: Partial<DesktopActionExecutionRecord> &
      Pick<DesktopActionExecutionRecord, 'result' | 'outcome'>,
  ): DesktopActionExecutionRecord => ({
    actionRequest: request,
    targetSummary: gate.targetSummary ?? request.target.targetId,
    policyDecision: gate.actionPolicyDecision,
    approval: scope.approval ?? gate.actionApproval ?? null,
    attemptId: '',
    grantId: '',
    route: gate.normalizedRoute ?? '',
    grantState: null,
    dispatched: false,
    normalizedArgsHash: request.action.argsHash,
    observationGeneration: request.target.generation,
    runGeneration: scope.runGeneration,
    stopEpoch: scope.stopEpoch,
    ...overrides,
  });
  const denied = (
    reason: string,
    extra: Partial<DesktopActionExecutionRecord> = {},
  ): DesktopActionExecutionRecord =>
    base({
      result: toolFailure(toolName, 'desktop_args_mismatch', reason),
      outcome: 'denied',
      guardErrorCode: 'desktop_args_mismatch',
      ...extra,
    });

  // 未注入服务端运行时：仍经唯一入口，由 GuardedToolExecutor 默认拒绝（不调用底层工具）
  if (!runtime) {
    let code: EntryToolErrorCode | undefined;
    const result = await executeEntryToolCall(
      input.entry,
      input.tool,
      input.rawArgs,
      input.toolCtx,
      input.timeoutMs,
      { onGuardDenied: (value) => { code = value; } },
    );
    return base({
      result,
      outcome: code ? outcomeForGuardCode(code) : result.ok ? 'succeeded' : 'failed',
      ...(code ? { guardErrorCode: code } : {}),
    });
  }

  if (request.runId !== scope.runId) return denied('ActionRequest.runId 与运行作用域不一致');
  const validation = validateDesktopActionArgs({
    toolName,
    rawArgs: input.rawArgs,
    trustedContext: scope.trustedContext ?? null,
    gate,
  });
  if (!validation.ok) {
    return denied(validation.reason, validation.route ? { route: validation.route } : {});
  }
  const normalized = validation.normalized;

  const issuedAt = now;
  const expiresAt = expiryOf(request.expiresAt, now);
  if (!(expiresAt > issuedAt)) return denied('CONTEXT_EXPIRED', { route: normalized.route });

  const attemptId = randomUUID();
  const grantId = randomUUID();
  try {
    runtime.attemptGrants.prepare({
      grantId,
      runId: request.runId,
      callId: request.callId,
      attemptId,
      toolName,
      route: normalized.route,
      targetId: request.target.targetId,
      observationGeneration: request.target.generation,
      policyHash,
      runGeneration: scope.runGeneration,
      stopEpoch: scope.stopEpoch,
      argsHash: normalized.argsHash,
      issuedAt,
      expiresAt,
    });
  } catch {
    return base({
      attemptId,
      grantId,
      route: normalized.route,
      result: toolFailure(toolName, 'desktop_attempt_grant_denied', 'AttemptGrant 构造失败'),
      outcome: 'denied',
      guardErrorCode: 'desktop_attempt_grant_denied',
    });
  }
  const approved = runtime.attemptGrants.approve(grantId);
  if (!approved.ok) {
    cancelIfPending(runtime, grantId, 'GRANT_APPROVE_FAILED');
    return base({
      attemptId,
      grantId,
      route: normalized.route,
      grantState: runtime.attemptGrants.get(grantId)?.state ?? approved.state ?? null,
      result: toolFailure(toolName, 'desktop_attempt_grant_denied', 'AttemptGrant 批准失败'),
      outcome: 'denied',
      guardErrorCode: 'desktop_attempt_grant_denied',
    });
  }

  let context: ActionContext;
  try {
    const providerIdentity =
      scope.providerIdentity ??
      runtime.resolveProviderIdentity?.({
        targetId: request.target.targetId,
        generation: request.target.generation,
      }) ??
      { kind: request.target.source, targetId: request.target.targetId };
    context = buildServerActionContext({
      request,
      attemptId,
      grantId,
      args: normalized.normalized,
      providerIdentity,
      approval: scope.approval ?? gate.actionApproval ?? null,
      source: scope.source,
      runGeneration: scope.runGeneration,
      stopEpoch: scope.stopEpoch,
      issuedAt,
      expiresAt,
      policyVersion,
      policyHash,
    });
  } catch (error) {
    cancelIfPending(runtime, grantId, 'INVALID_ACTION_CONTEXT');
    const message = error instanceof Error ? error.message : 'ActionContext 无效';
    return base({
      attemptId,
      grantId,
      route: normalized.route,
      grantState: runtime.attemptGrants.get(grantId)?.state ?? null,
      result: toolFailure(toolName, 'invalid_action_context', message),
      outcome: 'denied',
      guardErrorCode: 'invalid_action_context',
    });
  }

  // v7.10 P2-5：动态运行态 provider 必需（缺失 → authorizer 失败关闭 desktop_run_state_unavailable）；
  // 不再用静态 scope.stopEpoch 兜底，避免复核等待期间仅 stopEpoch 变化时漏检。
  const provider = runtime.getRunState as DesktopRunStateProvider | undefined;
  const getRunState: DesktopRunStateProvider | undefined = provider
    ? (query) => {
        const state = provider(query);
        if (!state) return null;
        return { ...state, stopped: state.stopped || scope.isStopped?.() === true || input.signal?.aborted === true };
      }
    : undefined;

  let guardErrorCode: EntryToolErrorCode | undefined;
  let result: ToolResult | undefined;
  let thrown: unknown;
  const guarded = createGuardedDispatchWrapper({ runtime, scope, grantId, toolName });
  const guardedDispatch = guarded.dispatch;
  try {
    result = await executeEntryToolCall(
      input.entry,
      input.tool,
      input.rawArgs,
      input.toolCtx,
      input.timeoutMs,
      {
        actionContext: context,
        authorization: {
          attemptGrants: runtime.attemptGrants,
          ticketStore: runtime.ticketStore,
          ...(runtime.revalidateTarget ? { revalidateTarget: runtime.revalidateTarget } : {}),
          ...(getRunState ? { getRunState } : {}),
        },
        ...(guardedDispatch ? { dispatch: guardedDispatch } : {}),
        ...(scope.trustedContext ? { trustedContext: scope.trustedContext } : {}),
        now: nowFn,
        onGuardDenied: (code) => { guardErrorCode = code; },
      },
    );
  } catch (error) {
    thrown = error;
  }

  if (thrown !== undefined) {
    // dispatch 抛错：可能已发出写请求，保守记 outcome_unknown，不自动重试
    const current = runtime.attemptGrants.get(grantId);
    if (current?.state === 'ticket_issued') {
      runtime.attemptGrants.markDispatched(grantId);
      runtime.attemptGrants.markOutcomeUnknown(grantId);
    }
    const message = thrown instanceof Error ? thrown.message : String(thrown);
    return base({
      attemptId,
      grantId,
      route: normalized.route,
      grantState: runtime.attemptGrants.get(grantId)?.state ?? current?.state ?? null,
      dispatched: true,
      outcome: 'outcome_unknown',
      result: { ok: false, output: `桌面动作结果未知：${message}`, summary: '结果未知（可能已执行）', outcomeUnknown: true },
    });
  }

  const resolved = result as ToolResult;
  if (guarded.wasBlocked()) {
    return base({
      attemptId,
      grantId,
      route: normalized.route,
      grantState: runtime.attemptGrants.get(grantId)?.state ?? null,
      dispatched: false,
      outcome: 'failed',
      result: resolved,
    });
  }
  if (guardErrorCode !== undefined) {
    cancelIfPending(runtime, grantId, `GUARD_${guardErrorCode}`);
    return base({
      attemptId,
      grantId,
      route: normalized.route,
      guardErrorCode,
      grantState: runtime.attemptGrants.get(grantId)?.state ?? null,
      dispatched: false,
      outcome: outcomeForGuardCode(guardErrorCode),
      result: resolved,
    });
  }
  return base({
    attemptId,
    grantId,
    route: normalized.route,
    grantState: runtime.attemptGrants.get(grantId)?.state ?? null,
    dispatched: true,
    outcome: resolved.ok ? 'succeeded' : 'failed',
    result: resolved,
  });
}
