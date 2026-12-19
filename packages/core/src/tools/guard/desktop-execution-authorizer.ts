import { createHash } from 'node:crypto';
import {
  canonicalJson,
  normalizeDesktopAction,
  type DesktopTrustedContext,
  type NormalizedDesktopAction,
} from '@wbfm/shared/schemas';
import type { ActionContext } from './action-context';
import type {
  AttemptGrant,
  AttemptGrantStore,
  RouteTicket,
  TicketStore,
} from '../../services/action-tickets/index';

/**
 * v7.10 Task 2：GuardedToolExecutor 内、真实副作用前的最终 authorizeExecution。
 * 顺序：当前 args 重新规范化 → 与 ActionContext/AttemptGrant 全字段比对 → 运行态/停止代际 →
 * 目标只读复核 → 同步 CAS approved→commit_started → TicketStore 签发 RouteTicket。
 * 本模块不消费 RouteTicket、不调用 desktop；desktop 仅通过 core 内部 redeem 在线核销。
 */

export type DesktopAuthorizationErrorCode =
  | 'desktop_args_mismatch'
  | 'desktop_attempt_grant_denied'
  | 'desktop_target_recheck_failed'
  | 'desktop_run_stopped'
  | 'desktop_stop_epoch_changed'
  | 'desktop_run_state_unavailable'
  | 'desktop_ticket_issue_failed';

export type DesktopAuthorizationFailure = {
  ok: false;
  errorCode: DesktopAuthorizationErrorCode;
  reasonCode?: string;
  message: string;
};

export type DesktopAuthorizationSuccess = {
  ok: true;
  normalized: NormalizedDesktopAction;
  ticket: RouteTicket;
  attemptGrant: AttemptGrant;
};

export type DesktopAuthorizationResult =
  | DesktopAuthorizationSuccess
  | DesktopAuthorizationFailure;

export type TargetRecheckResult = { ok: true } | { ok: false; reasonCode?: string };

export type DesktopTargetRevalidator = (input: {
  context: ActionContext;
  normalized: NormalizedDesktopAction;
  route: string;
  now: number;
  signal?: AbortSignal;
}) => TargetRecheckResult | Promise<TargetRecheckResult>;

export interface DesktopRunState {
  stopped: boolean;
  stopEpoch: number;
  runGeneration?: number;
}

export type DesktopRunStateProvider = (input: {
  runId: string;
  runGeneration: number;
}) => DesktopRunState | null;

export interface DesktopExecutionAuthorization {
  attemptGrants: AttemptGrantStore;
  ticketStore: Pick<TicketStore, 'issue' | 'get'>;
  /** Task 3 接入真实只读目标复核；缺省失败关闭 */
  revalidateTarget?: DesktopTargetRevalidator;
  /** 运行停止状态与 stopEpoch；缺省失败关闭 */
  getRunState?: DesktopRunStateProvider;
}

export interface AuthorizeDesktopExecutionInput {
  toolName: string;
  rawArgs: unknown;
  context: ActionContext;
  /** 仅服务端 trustedContext（browser runId/policyDomains）；模型不可提供 */
  trustedContext?: DesktopTrustedContext | null;
  deps: DesktopExecutionAuthorization;
  now: number;
  signal?: AbortSignal;
}

function fail(
  errorCode: DesktopAuthorizationErrorCode,
  message: string,
  reasonCode?: string,
): DesktopAuthorizationFailure {
  return { ok: false, errorCode, message, ...(reasonCode ? { reasonCode } : {}) };
}

function sha256Canonical(value: unknown): string | null {
  try {
    return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
  } catch {
    return null;
  }
}

function trustedContextFor(
  context: ActionContext,
  trustedContext: DesktopTrustedContext | null | undefined,
): { ok: true; value?: DesktopTrustedContext } | { ok: false } {
  if (!context.toolName.startsWith('browser_')) {
    // 非 browser 工具不得消费 trustedContext（normalizeDesktopAction 会 fail-closed）
    if (trustedContext !== undefined && trustedContext !== null) {
      const keys = Object.keys(trustedContext);
      if (keys.length > 0) return { ok: false };
    }
    return { ok: true };
  }
  if (trustedContext?.runId !== undefined && trustedContext.runId !== context.runId) {
    return { ok: false };
  }
  if (context.toolName === 'browser_open') {
    return {
      ok: true,
      value: {
        runId: context.runId,
        ...(trustedContext?.policyDomains ? { policyDomains: trustedContext.policyDomains } : {}),
      },
    };
  }
  return { ok: true, value: { runId: context.runId } };
}

function grantBindingMismatch(
  grant: AttemptGrant,
  context: ActionContext,
  route: string,
  argsHash: string,
): string | null {
  if (grant.runId !== context.runId) return 'RUN_MISMATCH';
  if (grant.callId !== context.callId) return 'CALL_MISMATCH';
  if (grant.attemptId !== context.attemptId) return 'ATTEMPT_MISMATCH';
  if (grant.toolName !== context.toolName) return 'TOOL_MISMATCH';
  if (grant.route !== route) return 'ROUTE_MISMATCH';
  if (grant.targetId !== context.targetId) return 'TARGET_MISMATCH';
  if (grant.observationGeneration !== context.observationGeneration) return 'GENERATION_MISMATCH';
  if (grant.argsHash !== argsHash) return 'ARGS_HASH_MISMATCH';
  if (grant.policyHash !== context.policyHash) return 'POLICY_HASH_MISMATCH';
  if (grant.runGeneration !== context.runGeneration) return 'RUN_GENERATION_MISMATCH';
  if (grant.stopEpoch !== context.stopEpoch) return 'STOP_EPOCH_CHANGED';
  return null;
}

function checkRunState(
  deps: DesktopExecutionAuthorization,
  context: ActionContext,
  signal?: AbortSignal,
): { ok: true } | DesktopAuthorizationFailure {
  if (signal?.aborted) {
    deps.attemptGrants.cancel(context.grantId, 'STOP_SIGNAL');
    return fail('desktop_run_stopped', '运行已停止，桌面写动作被拒绝', 'STOP_SIGNAL');
  }
  const provider = deps.getRunState;
  if (!provider) {
    return fail('desktop_run_state_unavailable', '未提供运行停止状态，桌面写动作失败关闭');
  }
  const state = provider({ runId: context.runId, runGeneration: context.runGeneration });
  if (!state) {
    return fail('desktop_run_state_unavailable', '运行状态不可用，桌面写动作失败关闭');
  }
  if (state.stopped) {
    deps.attemptGrants.cancel(context.grantId, 'STOP_SIGNAL');
    return fail('desktop_run_stopped', '运行已停止，桌面写动作被拒绝', 'STOP_SIGNAL');
  }
  if (state.stopEpoch !== context.stopEpoch) {
    deps.attemptGrants.cancel(context.grantId, 'STOP_EPOCH_CHANGED');
    return fail('desktop_stop_epoch_changed', 'stopEpoch 已变化，旧授权失效', 'STOP_EPOCH_CHANGED');
  }
  if (state.runGeneration !== undefined && state.runGeneration !== context.runGeneration) {
    deps.attemptGrants.cancel(context.grantId, 'RUN_CLEANUP');
    return fail('desktop_stop_epoch_changed', 'runGeneration 已变化，旧授权失效', 'RUN_GENERATION_MISMATCH');
  }
  return { ok: true };
}

export async function authorizeDesktopExecution(
  input: AuthorizeDesktopExecutionInput,
): Promise<DesktopAuthorizationResult> {
  const { context, deps, now } = input;
  if (context.expiresAt <= now) {
    return fail('desktop_args_mismatch', 'ActionContext 已过期', 'CONTEXT_EXPIRED');
  }
  const trusted = trustedContextFor(context, input.trustedContext);
  if (!trusted.ok) {
    return fail('desktop_args_mismatch', 'trustedContext 与 ActionContext 不一致或未被该工具消费', 'TRUSTED_CONTEXT_UNCONSUMED');
  }
  const normalizedResult = normalizeDesktopAction(input.toolName, input.rawArgs, trusted.value);
  if (!normalizedResult.ok) {
    return fail(
      'desktop_args_mismatch',
      `当前实际参数规范化失败：${normalizedResult.message}`,
      `NORMALIZE_${normalizedResult.errorCode.toUpperCase()}`,
    );
  }
  const normalized = normalizedResult;
  if (normalized.access !== 'write') {
    return fail('desktop_args_mismatch', `工具 ${input.toolName} 不是桌面写动作`, 'NOT_DESKTOP_WRITE');
  }
  if (normalized.argsHash !== context.argsHash) {
    return fail('desktop_args_mismatch', '当前实际参数与 ActionContext.argsHash 不一致', 'ARGS_HASH_MISMATCH');
  }
  const contextArgsHash = sha256Canonical(context.args);
  if (contextArgsHash !== context.argsHash || contextArgsHash !== normalized.argsHash) {
    return fail('desktop_args_mismatch', 'ActionContext.args 与规范化参数不一致', 'CONTEXT_ARGS_MISMATCH');
  }
  if (canonicalJson(context.args) !== normalized.canonical) {
    return fail('desktop_args_mismatch', 'ActionContext.args 不是规范化单源对象', 'CONTEXT_ARGS_MISMATCH');
  }

  const grant = deps.attemptGrants.get(context.grantId);
  if (!grant) {
    return fail('desktop_attempt_grant_denied', '未找到对应 AttemptGrant', 'GRANT_NOT_FOUND');
  }
  if (grant.state !== 'approved') {
    return fail(
      'desktop_attempt_grant_denied',
      `AttemptGrant 状态 ${grant.state} 不允许提交`,
      grant.state === 'prepared' ? 'GRANT_NOT_APPROVED' : 'ILLEGAL_GRANT_STATE',
    );
  }
  const mismatch = grantBindingMismatch(grant, context, normalized.route, normalized.argsHash);
  if (mismatch !== null) {
    deps.attemptGrants.cancel(context.grantId, mismatch);
    return fail('desktop_attempt_grant_denied', `AttemptGrant 绑定不一致：${mismatch}`, mismatch);
  }
  if (now >= grant.expiresAt) {
    deps.attemptGrants.expire(context.grantId);
    return fail('desktop_attempt_grant_denied', 'AttemptGrant 已过期', 'GRANT_EXPIRED');
  }
  const preState = checkRunState(deps, context, input.signal);
  if (!preState.ok) return preState;

  const revalidate = deps.revalidateTarget;
  if (!revalidate) {
    deps.attemptGrants.cancel(context.grantId, 'TARGET_RECHECK_UNAVAILABLE');
    return fail('desktop_target_recheck_failed', '未提供目标只读复核，桌面写动作失败关闭', 'TARGET_RECHECK_UNAVAILABLE');
  }
  let recheck: TargetRecheckResult;
  try {
    recheck = await revalidate({
      context,
      normalized,
      route: normalized.route,
      now,
      ...(input.signal ? { signal: input.signal } : {}),
    });
  } catch {
    recheck = { ok: false, reasonCode: 'RECHECK_FAILED' };
  }
  if (!recheck.ok) {
    const reason = recheck.reasonCode ?? 'TARGET_STALE';
    deps.attemptGrants.cancel(context.grantId, reason);
    return fail('desktop_target_recheck_failed', `目标复核失败：${reason}`, reason);
  }
  // 复核等待期间可能发生停止/急停/代际变化：提交前再次同步检查
  const postState = checkRunState(deps, context, input.signal);
  if (!postState.ok) return postState;

  // 同步 CAS：approved → commit_started（此处不消费 RouteTicket）
  const committed = deps.attemptGrants.commitStarted(context.grantId);
  if (!committed.ok) {
    return fail(
      'desktop_attempt_grant_denied',
      `AttemptGrant 提交被拒绝：${committed.errorCode ?? 'commit_denied'}`,
      committed.errorCode ?? 'COMMIT_DENIED',
    );
  }
  const issued = deps.attemptGrants.issueTicket(context.grantId, {
    bodyHash: normalized.argsHash,
    targetId: context.targetId,
    now,
    issuer: deps.ticketStore,
  });
  if (!issued.ok || !issued.grant?.ticketId) {
    return fail(
      'desktop_ticket_issue_failed',
      `RouteTicket 签发失败：${issued.reasonCode ?? issued.errorCode ?? 'issue_failed'}`,
      issued.reasonCode ?? issued.errorCode ?? 'TICKET_ISSUE_FAILED',
    );
  }
  const ticket = deps.ticketStore.get(issued.grant.ticketId);
  if (!ticket) {
    return fail('desktop_ticket_issue_failed', 'RouteTicket 签发后不可读取', 'TICKET_NOT_FOUND');
  }
  return { ok: true, normalized, ticket, attemptGrant: issued.grant };
}
