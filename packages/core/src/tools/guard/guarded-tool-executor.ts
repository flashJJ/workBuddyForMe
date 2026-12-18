import { isDesktopWriteTool } from '../../governance/policy';
import { validateActionContext, type ActionContext } from './action-context';

/**
 * v7.10 Task 0：唯一最终执行拦截点骨架（spec §0.3 / §0.4 / TR-0.8）。
 *
 * 本切片仅落默认拒绝骨架与单测：
 * - 桌面写工具（DESKTOP_WRITE_TOOLS 11 项）无可信 ActionContext → action_context_required；
 * - ActionContext 无效/工具名不匹配/已过期 → invalid_action_context；
 * - 合法 ActionContext 仍返回 desktop_write_unavailable：尚未接入 AttemptGrant/RouteTicket/在线 redeem/目标与代际复核，
 *   任何真实桌面写执行都保持失败关闭；
 * - 非桌面写工具（含只读桌面工具）直接透传到底层 execute，保持现有行为。
 *
 * 注意：本模块尚未接入 TaskLoop/tool-runtime/flow/subagent/debug 等现有执行路径；
 * 全入口迁移与 AttemptGrant/RouteTicket 接线属于后续切片（Task 2/Task 4），当前不改变现有工具执行链。
 */

export type GuardedToolErrorCode =
  | 'action_context_required'
  | 'invalid_action_context'
  | 'desktop_write_unavailable';

export interface GuardedToolExecutionInput<T> {
  toolName: string;
  rawArgs: unknown;
  /** 仅 core 服务端可信域可提供；模型/普通 HTTP/flow/subagent 不可构造或伪造 */
  context?: ActionContext | null;
  /** 底层执行实现；仅在非桌面写工具（或后续放行链路）调用 */
  execute: (args: unknown, context: ActionContext | null) => Promise<T> | T;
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
 * 授权并执行一次工具调用（默认拒绝骨架）。
 * - 非桌面写工具：直接透传 execute 的返回值/异常，保持现有行为；
 * - 桌面写工具：任何情况下都不调用 execute，失败关闭并返回明确错误码。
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

  // Task 0 骨架：尚未接 AttemptGrant(commit_started CAS)/RouteTicket/在线 redeem/目标与代际复核，保持失败关闭
  return {
    ok: false,
    errorCode: 'desktop_write_unavailable',
    message: `桌面写工具 ${toolName} 尚未接入 AttemptGrant/RouteTicket/在线 redeem 链，默认拒绝执行`,
  };
}

/** 默认执行器实例（骨架阶段仅返回同一授权执行函数；不接入现有执行路径） */
export function createGuardedToolExecutor(): GuardedToolExecutor {
  return { authorizeAndExecuteToolCall };
}
