/**
 * v7.10 Task 2：GuardedToolExecutor 内、真实副作用前的最终 authorizeExecution。
 * 顺序：当前 args 重新规范化 → 与 ActionContext/AttemptGrant 全字段比对 → 运行态/停止代际 →
 * 目标只读复核 → 同步 CAS approved→commit_started → TicketStore 签发 RouteTicket。
 * 本模块不消费 RouteTicket、不调用 desktop；desktop 仅通过 core 内部 redeem 在线核销。
 */

import { canonicalJson, normalizeDesktopAction } from '@wbfm/shared/schemas';
import {
  checkRunState, fail, grantBindingMismatch, sha256Canonical, trustedContextFor,
  type AuthorizeDesktopExecutionInput, type DesktopAuthorizationResult, type TargetRecheckResult,
} from './desktop-execution-authorizer-support';

export type {
  AuthorizeDesktopExecutionInput,
  DesktopAuthorizationErrorCode,
  DesktopAuthorizationFailure,
  DesktopAuthorizationResult,
  DesktopAuthorizationSuccess,
  DesktopExecutionAuthorization,
  DesktopRunState,
  DesktopRunStateProvider,
  DesktopTargetRevalidator,
  TargetRecheckResult,
} from './desktop-execution-authorizer-support';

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
