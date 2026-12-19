import type { AgentPolicy, DesktopTrustedContext } from '@wbfm/shared/schemas';

/**
 * v7.10 Task 4：门控/执行链共用的受信任上下文构造（单一来源，避免双处漂移）。
 * 仅服务端按工具声明范围提供：runId 仅 browser_*，policyDomains 仅 browser_open。
 */
export type DesktopTrustedContextResult =
  | { ok: true; value?: DesktopTrustedContext }
  | { ok: false; message: string };

export function buildDesktopTrustedContext(
  toolName: string,
  runId: string | null | undefined,
  policy: AgentPolicy,
): DesktopTrustedContextResult {
  if (!toolName.startsWith('browser_')) return { ok: true };
  if (typeof runId !== 'string' || runId.length === 0) {
    return { ok: false, message: `浏览器工具 ${toolName} 缺少受信任的 runId` };
  }
  if (toolName === 'browser_open') {
    return {
      ok: true,
      value: {
        runId,
        policyDomains: {
          allow: [...policy.domains.allow],
          deny: [...policy.domains.deny],
        },
      },
    };
  }
  return { ok: true, value: { runId } };
}
