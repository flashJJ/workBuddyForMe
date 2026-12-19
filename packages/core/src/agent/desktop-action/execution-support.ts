import {
  normalizeDesktopAction,
  type DesktopTrustedContext,
  type NormalizedDesktopAction,
} from '@wbfm/shared/schemas';
import { ATTEMPT_GRANT_TTL_MS } from '../../services/action-tickets/index';
import type { ToolResult } from '../../tools/types';
import type { EntryToolErrorCode } from '../../tools/tool-executor';
import type {
  DesktopActionGateMeta,
  DesktopActionOutcome,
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
