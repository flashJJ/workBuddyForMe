import {
  normalizeDesktopAction,
  type DesktopTrustedContext,
  type NormalizedDesktopAction,
} from '@wbfm/shared/schemas';
import { ATTEMPT_GRANT_TTL_MS } from '../../services/action-tickets/index';
import type { ToolResult } from '../../tools/types';
import type { EntryToolErrorCode } from '../../tools/tool-executor';
import type { GuardedToolDispatchInput } from '../../tools/guard/guarded-tool-executor';
import type {
  DesktopActionGateMeta,
  DesktopActionOutcome,
  DesktopActionRunScope,
  DesktopActionRuntime,
} from './types';

/** v7.10 Task 4：受控桌面动作执行的纯辅助（结果构造/拒绝归类/单源规范化复核）。 */

export function toolFailure(toolName: string, code: string, message: string): ToolResult {
  return {
    ok: false,
    output: `桌面工具 ${toolName} 未执行（${code}）：${message}`,
    summary: `已拒绝：${code}`,
    evidence: {
      source: toolName,
      coverage: '未执行',
      limitations: [`${code}：${message}`],
      capturedAt: new Date().toISOString(),
    },
  };
}

export function outcomeForGuardCode(code: EntryToolErrorCode): DesktopActionOutcome {
  if (
    code === 'desktop_write_unavailable' ||
    code === 'action_context_required' ||
    code === 'invalid_action_context' ||
    code === 'desktop_write_disabled_entry'
  ) {
    return 'unavailable';
  }
  return 'denied';
}

export function cancelIfPending(
  runtime: DesktopActionRuntime,
  grantId: string,
  reason: string,
): void {
  const state = runtime.attemptGrants.get(grantId)?.state;
  if (
    state === 'prepared' ||
    state === 'approved' ||
    state === 'commit_started' ||
    state === 'ticket_issued'
  ) {
    try {
      runtime.attemptGrants.cancel(grantId, reason);
    } catch {
      // 清理失败不覆盖原始拒绝结果；票据按 TTL 过期
    }
  }
}

export function expiryOf(requestExpiresAt: string, now: number): number {
  const parsed = Date.parse(requestExpiresAt);
  const requestExpiry = Number.isFinite(parsed) ? parsed : now + ATTEMPT_GRANT_TTL_MS;
  return Math.min(requestExpiry, now + ATTEMPT_GRANT_TTL_MS);
}

export interface GuardedDispatchWrapper {
  dispatch?: (input: GuardedToolDispatchInput) => Promise<ToolResult>;
  wasBlocked: () => boolean;
}

/**
 * v7.10 Task 4：包装运行时分发回调，串起 AttemptGrant 状态机与 fetch 前提交点。
 * 顺序：提交点钩子（TaskLoop 写 dispatched 信封）→ ticket_issued→dispatched → 真实 dispatch；
 * 钩子失败禁止 fetch（grant→failed、票取消）；dispatch 返回 ok/false 转 succeeded/failed；异常保守 outcome_unknown。
 */
export function createGuardedDispatchWrapper(input: {
  runtime: DesktopActionRuntime;
  scope: DesktopActionRunScope;
  grantId: string;
  toolName: string;
}): GuardedDispatchWrapper {
  const baseDispatch = input.runtime.dispatch;
  if (!baseDispatch) return { wasBlocked: () => false };
  let blocked = false;
  const dispatch = async (dispatchInput: GuardedToolDispatchInput): Promise<ToolResult> => {
    const { runtime, scope, grantId, toolName } = input;
    if (scope.beforeDispatch) {
      let commit: { ok: boolean; reasonCode?: string };
      try {
        commit = await scope.beforeDispatch({
          normalized: dispatchInput.normalized,
          ticket: dispatchInput.ticket,
          context: dispatchInput.context,
        });
      } catch {
        commit = { ok: false, reasonCode: 'DISPATCH_MARKER_PERSIST_FAILED' };
      }
      if (!commit.ok) {
        blocked = true;
        runtime.attemptGrants.fail(grantId, 'DISPATCH_MARKER_PERSIST_FAILED');
        try {
          runtime.ticketStore.cancel(dispatchInput.ticket.ticketId, 'TICKET_CANCELLED');
        } catch {
          // 取消失败按 TTL 过期，绝不发送 fetch
        }
        return toolFailure(
          toolName,
          'desktop_dispatch_blocked',
          `提交点持久化失败（${commit.reasonCode ?? 'DISPATCH_MARKER_PERSIST_FAILED'}），已禁止发送写请求`,
        );
      }
    }
    if (runtime.attemptGrants.get(grantId)?.state === 'ticket_issued') {
      runtime.attemptGrants.markDispatched(grantId);
    }
    try {
      const outcome = await baseDispatch(dispatchInput);
      if (outcome.ok) {
        runtime.attemptGrants.markSucceeded(grantId);
      } else {
        runtime.attemptGrants.markFailed(grantId, 'DESKTOP_PRE_EXECUTION_FAILED');
      }
      return outcome;
    } catch (error) {
      runtime.attemptGrants.markOutcomeUnknown(grantId);
      try {
        runtime.ticketStore.markOutcomeUnknown(dispatchInput.ticket.ticketId);
      } catch {
        // 票状态不允许迁移时保持原态，由 TTL/恢复收敛
      }
      throw error;
    }
  };
  return { dispatch, wasBlocked: () => blocked };
}

export type NormalizeValidation =
  | { ok: true; normalized: NormalizedDesktopAction }
  | { ok: false; reason: string; route?: string };

/** 单源规范化复核：与门控同一入口；对 argsHash 漂移/route 不一致/非写动作一律拒绝 */
export function validateDesktopActionArgs(input: {
  toolName: string;
  rawArgs: unknown;
  trustedContext?: DesktopTrustedContext | null;
  gate: DesktopActionGateMeta;
}): NormalizeValidation {
  const normalizedResult = normalizeDesktopAction(
    input.toolName,
    input.rawArgs,
    input.trustedContext ?? undefined,
  );
  if (!normalizedResult.ok) return { ok: false, reason: normalizedResult.message };
  if (normalizedResult.access !== 'write') return { ok: false, reason: 'NOT_DESKTOP_WRITE' };
  if (normalizedResult.argsHash !== input.gate.actionRequest.action.argsHash) {
    return { ok: false, reason: 'ARGS_HASH_MISMATCH', route: normalizedResult.route };
  }
  if (
    input.gate.normalizedRoute &&
    normalizedResult.route !== input.gate.normalizedRoute
  ) {
    return { ok: false, reason: 'ROUTE_MISMATCH', route: normalizedResult.route };
  }
  return { ok: true, normalized: normalizedResult };
}
