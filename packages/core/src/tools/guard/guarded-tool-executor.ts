import type { DesktopTrustedContext, NormalizedDesktopAction } from '@wbfm/shared/schemas';
import type { RouteTicket } from '../../services/action-tickets/index';
import { isDesktopWriteTool } from '../../governance/policy';
import { validateActionContext, type ActionContext } from './action-context';
import {
  authorizeDesktopExecution,
  type DesktopAuthorizationErrorCode,
  type DesktopExecutionAuthorization,
} from './desktop-execution-authorizer';

/**
 * v7.10 Task 0/2：唯一最终执行拦截点。
 * - 桌面写工具（DESKTOP_WRITE_TOOLS 11 项）无可信 ActionContext → action_context_required；
 * - ActionContext 无效/工具名不匹配/已过期 → invalid_action_context；
 * - 默认未提供服务端授权链（authorization + dispatch）时仍返回 desktop_write_unavailable，绝不调用 execute；
 * - 提供服务端授权链时在副作用前执行 authorizeDesktopExecution（AttemptGrant CAS + 目标复核 + stopEpoch +
 *   TicketStore 签发 RouteTicket），仅授权成功才交给受信 dispatch（Task 4 接线）；绝不调用底层 execute；
 * - 非桌面写工具（含只读桌面工具）直接透传 execute，保持现有行为。
 */

export type GuardedToolErrorCode =
  | 'action_context_required'
  | 'invalid_action_context'
  | 'desktop_write_unavailable'
  | DesktopAuthorizationErrorCode;

export interface GuardedToolDispatchInput {
  normalized: NormalizedDesktopAction;
  ticket: RouteTicket;
  context: ActionContext;
}

export interface GuardedToolExecutionInput<T> {
  toolName: string;
  rawArgs: unknown;
  /** 仅 core 服务端可信域可提供；模型/普通 HTTP/flow/subagent 不可构造或伪造 */
  context?: ActionContext | null;
  /** 底层执行实现；仅非桌面写工具调用（桌面写只能走受信 dispatch，不触达裸 execute） */
  execute: (args: unknown, context: ActionContext | null) => Promise<T> | T;
  /** v7.10 Task 2：桌面写最终授权链依赖（仅 core 服务端注入） */
  authorization?: DesktopExecutionAuthorization | null;
  /** v7.10 Task 2：授权成功后的受信分发回调（Task 4 接线；缺省仍失败关闭） */
  dispatch?: (input: GuardedToolDispatchInput) => Promise<T> | T;
  /** v7.10 Task 2：仅服务端 trustedContext（browser runId/policyDomains） */
  trustedContext?: DesktopTrustedContext | null;
  signal?: AbortSignal;
  /** 可注入时钟（毫秒）；缺省 Date.now */
  now?: () => number;
}

export type GuardedToolExecutionResult<T> =
  | { ok: true; result: T }
  | { ok: false; errorCode: GuardedToolErrorCode; message: string };

/** 唯一最终执行拦截点契约 */
export interface GuardedToolExecutor {
  authorizeAndExecuteToolCall: typeof authorizeAndExecuteToolCall;
}

/**
 * 授权并执行一次工具调用。
 * - 非桌面写工具：直接透传 execute 的返回值/异常，保持现有行为；
 * - 桌面写工具：必须持有合法 ActionContext + 服务端授权链；否则失败关闭且不调用 execute。
 */
export async function authorizeAndExecuteToolCall<T>(
  input: GuardedToolExecutionInput<T>,
): Promise<GuardedToolExecutionResult<T>> {
  const { toolName, rawArgs, context, execute } = input;

  if (!isDesktopWriteTool(toolName)) {
    const result = await execute(rawArgs, context ?? null);
    return { ok: true, result };
  }

  if (context === null || context === undefined) {
    return {
      ok: false,
      errorCode: 'action_context_required',
      message: `桌面写工具 ${toolName} 缺少可信 ActionContext，默认拒绝执行`,
    };
  }

  const validation = validateActionContext(context);
  if (!validation.ok) {
    return {
      ok: false,
      errorCode: 'invalid_action_context',
      message: `桌面写工具 ${toolName} 的 ActionContext 无效：${validation.reason}`,
    };
  }
  const validContext = validation.context;

  if (validContext.toolName !== toolName) {
    return {
      ok: false,
      errorCode: 'invalid_action_context',
      message: `ActionContext.toolName=${validContext.toolName} 与实际调用 ${toolName} 不一致`,
    };
  }

  const nowMs = (input.now ?? Date.now)();
  if (!Number.isFinite(nowMs) || validContext.expiresAt <= nowMs) {
    return {
      ok: false,
      errorCode: 'invalid_action_context',
      message: `桌面写工具 ${toolName} 的 ActionContext 已过期或时钟无效`,
    };
  }

  // 未提供完整服务端授权链/受信分发：保持 Task 0 失败关闭，不触达任何底层执行
  if (!input.authorization || !input.dispatch) {
    return {
      ok: false,
      errorCode: 'desktop_write_unavailable',
      message: `桌面写工具 ${toolName} 尚未接入完整授权链/受信分发，默认拒绝执行`,
    };
  }

  const authorized = await authorizeDesktopExecution({
    toolName,
    rawArgs,
    context: validContext,
    trustedContext: input.trustedContext ?? null,
    deps: input.authorization,
    now: nowMs,
    ...(input.signal ? { signal: input.signal } : {}),
  });
  if (!authorized.ok) {
    return { ok: false, errorCode: authorized.errorCode, message: authorized.message };
  }
  const result = await input.dispatch({
    normalized: authorized.normalized,
    ticket: authorized.ticket,
    context: validContext,
  });
  return { ok: true, result };
}

/** 默认执行器实例（无注入授权链时桌面写保持失败关闭） */
export function createGuardedToolExecutor(): GuardedToolExecutor {
  return { authorizeAndExecuteToolCall };
}
