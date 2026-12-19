import { createHash } from 'node:crypto';
import { canonicalJson } from '@wbfm/shared/schemas';
import type { ComputerChannelClient } from '../../computer/channel-client';
import type { ToolResult } from '../types';
import type { GuardedToolDispatchInput } from './guarded-tool-executor';
import { classifyWriteResponse } from './write-response';

/**
 * v7.10 Task 4：真实桌面写 dispatch（core 受信分发回调）。
 * - 仅接受 GuardedToolExecutor 签发的 issued 票；发送前复核票绑定/canonical body/哈希一致；
 * - 仅经 ComputerChannelClient.dispatchWrite 携带一次性票头发送，不重试、不落 ticket 明文；
 * - 响应一律交 classifyWriteResponse 归类：failed(pre_execution) 返回 ok:false；
 *   outcome_unknown 抛出异常，由执行链保守记 outcome_unknown 且禁止自动重试。
 */

export interface DesktopWriteDispatchOptions {
  channel: Pick<ComputerChannelClient, 'dispatchWrite'>;
  now?: () => number;
}

export type DesktopWriteDispatchFn = (input: GuardedToolDispatchInput) => Promise<ToolResult>;

function notExecuted(toolName: string, code: string, message: string, now: () => number): ToolResult {
  return {
    ok: false,
    output: `桌面动作未执行（${code}）：${message}`,
    summary: `未执行：${code}`,
    evidence: {
      source: toolName,
      coverage: '未执行',
      limitations: [`${code}：${message}`],
      capturedAt: new Date(now()).toISOString(),
    },
  };
}

export function createDesktopActionDispatch(options: DesktopWriteDispatchOptions): DesktopWriteDispatchFn {
  const now = options.now ?? Date.now;
  return async ({ normalized, ticket, context }) => {
    if (ticket.state !== 'issued') {
      return notExecuted(normalized.toolName, 'TICKET_NOT_ISSUED', '票状态非 issued，禁止发送写请求', now);
    }
    if (ticket.route !== normalized.route) {
      return notExecuted(normalized.toolName, 'ROUTE_MISMATCH', '票路由与规范化动作不一致', now);
    }
    if (ticket.bodyHash !== normalized.argsHash) {
      return notExecuted(normalized.toolName, 'BODY_HASH_MISMATCH', '票 bodyHash 与规范化参数哈希不一致', now);
    }
    if (
      ticket.runId !== context.runId ||
      ticket.callId !== context.callId ||
      ticket.attemptId !== context.attemptId ||
      ticket.grantId !== context.grantId
    ) {
      return notExecuted(normalized.toolName, 'TICKET_BINDING_MISMATCH', '票绑定与 ActionContext 不一致', now);
    }
    let canonical: string;
    try {
      canonical = canonicalJson(normalized.normalized);
    } catch {
      return notExecuted(normalized.toolName, 'INVALID_ARGS', '规范化参数无法序列化', now);
    }
    const canonicalHash = createHash('sha256').update(canonical, 'utf8').digest('hex');
    if (canonical !== normalized.canonical || canonicalHash !== ticket.bodyHash) {
      return notExecuted(normalized.toolName, 'BODY_HASH_MISMATCH', 'canonical body 哈希不一致', now);
    }

    const transport = await options.channel.dispatchWrite({
      route: normalized.route,
      canonicalBody: canonical,
      ticketId: ticket.ticketId,
    });
    if (transport.preDispatchError) {
      return notExecuted(
        normalized.toolName,
        transport.preDispatchError.toUpperCase(),
        `写请求未发送（${transport.preDispatchError}）`,
        now,
      );
    }
    const classification = classifyWriteResponse({
      ...(transport.status !== undefined ? { status: transport.status } : {}),
      ...(transport.bodyText !== undefined ? { bodyText: transport.bodyText } : {}),
      ...(transport.connectionRefused ? { connectionRefused: true } : {}),
    });
    if (classification.outcome === 'succeeded') {
      return {
        ok: true,
        output: `桌面动作已执行（${normalized.route}）`,
        summary: '已执行',
      };
    }
    if (classification.outcome === 'failed') {
      const code = classification.errorCode ?? classification.reasonCode;
      return notExecuted(
        normalized.toolName,
        code,
        `桌面写路由返回 pre_execution${classification.phase ? `（${classification.phase}）` : ''}`,
        now,
      );
    }
    throw new Error(`桌面动作结果未知（${classification.reasonCode}）`);
  };
}
