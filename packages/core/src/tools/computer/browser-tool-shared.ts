import {
  BROWSER_BLOCKED_OUTPUT,
  BROWSER_RUN_REQUIRED_OUTPUT,
  BROWSER_UNAVAILABLE_OUTPUT,
  type BrowserOpenResponse,
} from '@wbfm/shared/schemas';
import { ChannelUnavailableError } from '../../computer/channel-client';
import type { ToolContext, ToolResult } from '../types';

/** v2.13 M5：浏览器工具共享降级/拒绝输出（外迁守行数门禁）；v7.10 起参数校验统一由 normalizeDesktopAction 负责 */

export function degraded(): ToolResult {
  return { ok: true, output: BROWSER_UNAVAILABLE_OUTPUT, summary: '隔离网页不可用（纯 Web 模式）' };
}

export function noRun(): ToolResult {
  return { ok: true, output: BROWSER_RUN_REQUIRED_OUTPUT, summary: '隔离网页需要任务运行上下文' };
}

export function noSession(): ToolResult {
  return { ok: false, output: '隔离网页会话尚未打开，请先调用 browser_open。', summary: '网页会话不存在' };
}

export function browserFailure(error: string | undefined, domain?: string): ToolResult {
  const text =
    error === 'SENSITIVE_FIELD'
      ? '隔离网页不向密码、支付或验证码等敏感字段写入内容；请由用户本人操作该字段。'
      : error === 'NAVIGATION_BLOCKED' || error === 'URL_REJECTED'
        ? `${BROWSER_BLOCKED_OUTPUT}${domain ? `（${domain}）` : ''}`
        : `网页操作失败：${error ?? '未知错误'}`;
  return { ok: false, output: text, summary: `网页操作失败（${error ?? 'unknown'}）` };
}

export function auditBlocked(ctx: ToolContext, error: string, domain?: string): void {
  ctx.governanceAudit?.({
    kind: 'policy_denied',
    tool: 'browser_open',
    reasonCode: error,
    ...(domain ? { outcome: `domain:${domain}` } : {}),
  });
}

export async function call<T>(fn: () => Promise<T>): Promise<T | null> {
  try {
    return await fn();
  } catch (error) {
    if (error instanceof ChannelUnavailableError) return null;
    throw error;
  }
}

export function summaryOfOpen(response: BrowserOpenResponse): string {
  return `已打开 ${response.domain ?? '网页'}`;
}
