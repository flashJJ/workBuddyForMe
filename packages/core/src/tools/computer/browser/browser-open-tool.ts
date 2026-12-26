import {
  BROWSER_BLOCKED_OUTPUT,
  type BrowserOpenRequest,
} from '@wbfm/shared/schemas';
import type { ComputerChannelClient } from '../../../computer/channel-client';
import { assertSafeUrlLiteral, ipv4ToInt, resolveAndAssertHost, SsrfBlockedError } from '../../ssrf-guard';
import type { Tool, ToolResult } from '../../types';
import {
  auditBlocked,
  browserFailure,
  call,
  degraded,
  noRun,
  summaryOfOpen,
} from '../browser-tool-shared';
import { normalizeToolAction } from '../normalize-action';

export function createBrowserOpenTool(client: ComputerChannelClient): Tool {
  return {
    name: 'browser_open',
    description:
      '在隔离浏览器窗口打开 http/https 网页（每次任务运行使用独立临时会话，不共享主浏览器登录态）。仅桌面端可用；域名受策略限制。',
    permission: 'danger',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: 'http/https 完整 URL' },
      },
      required: ['url'],
      additionalProperties: false,
    },
    async run(rawArgs, ctx): Promise<ToolResult> {
      const runId = ctx.runId;
      if (!runId) return noRun();
      const args = normalizeToolAction('browser_open', rawArgs, {
        runId,
        ...(ctx.policyDomains ? { policyDomains: ctx.policyDomains } : {}),
      }).normalized as unknown as BrowserOpenRequest;

      let safeUrl: URL;
      try {
        safeUrl = assertSafeUrlLiteral(args.url);
        // v7.38 P0-4：与 desktop evaluateBrowserUrl 同口径拒绝内嵌凭据 URL
        if (safeUrl.username || safeUrl.password) {
          auditBlocked(ctx, 'URL_REJECTED');
          return {
            ok: false,
            output: `${BROWSER_BLOCKED_OUTPUT}（拒绝含内嵌账号密码的 URL）`,
            summary: '网页目标被拒绝',
          };
        }
        const host = safeUrl.hostname.replace(/^\[|\]$/g, '');
        // 域名需 DNS 校验；IP 字面量已在 assertSafeUrlLiteral 中判定
        if (ipv4ToInt(host) === null && !host.includes(':')) await resolveAndAssertHost(host);
      } catch (error) {
        const reason = error instanceof SsrfBlockedError ? error.message : '网页目标被拒绝';
        auditBlocked(ctx, error instanceof SsrfBlockedError ? 'SSRF_BLOCKED' : 'URL_REJECTED');
        return { ok: false, output: `${BROWSER_BLOCKED_OUTPUT}（${reason}）`, summary: '网页目标被拒绝' };
      }

      const response = await call(() => client.browserOpen(args, ctx.signal));
      if (!response) return degraded();
      if (!response.ok) {
        auditBlocked(ctx, response.error ?? 'URL_REJECTED', response.blockedDomain);
        return browserFailure(response.error, response.blockedDomain);
      }
      return {
        ok: true,
        output:
          `已打开网页：${response.domain ?? ''}（标题：${response.title ?? '—'}，状态 ${response.status ?? 0}）。` +
          `会话 ${response.sessionId ?? ''}；URL 哈希 ${response.urlHash ?? ''}。页面内容请用 browser_read / browser_snapshot 获取。`,
        summary: summaryOfOpen(response),
      };
    },
  };
}
