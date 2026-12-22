/** 桌面执行授权类型与纯校验 helper（从 desktop-execution-authorizer.ts 外提，守 260 行预警） */
import { createHash } from 'node:crypto';
import { canonicalJson, type DesktopTrustedContext, type NormalizedDesktopAction } from '@wbfm/shared/schemas';
import type { ActionContext } from './action-context';
import type { AttemptGrant, AttemptGrantStore, RouteTicket, TicketStore } from '../../services/action-tickets/index';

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

export function fail(
  errorCode: DesktopAuthorizationErrorCode,
  message: string,
  reasonCode?: string,
): DesktopAuthorizationFailure {
  return { ok: false, errorCode, message, ...(reasonCode ? { reasonCode } : {}) };
}

export function sha256Canonical(value: unknown): string | null {
  try {
    return createHash('sha256').update(canonicalJson(value), 'utf8').digest('hex');
  } catch {
    return null;
  }
}

export function trustedContextFor(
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

export function grantBindingMismatch(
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

export function checkRunState(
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
