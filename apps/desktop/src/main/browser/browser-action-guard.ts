/**
 * v7.38 P0-4：隔离网页动作侧守卫（纯函数，便于单测）。
 * - 动作执行前按当前 URL 复核打开时的域名/协议/私网规则；
 * - browser_type 注入脚本命中密码/支付/验证码等敏感字段时拒绝写入（不聚焦、不写值、不派发事件）。
 */
import type { BrowserActionResponse, BrowserTypeRequest } from '@wbfm/shared/schemas';
import {
  evaluateBrowserUrl,
  SENSITIVE_AUTOCOMPLETE_PATTERN,
  SENSITIVE_FIELD_NAME_PATTERN,
  type BrowserDomainRules,
  type BrowserUrlOptions,
} from './browser-guard';
import { urlInfo } from './browser-url';

export interface BrowserActionUrlCheck {
  info: { domain: string; urlHash: string };
  blocked: 'URL_REJECTED' | 'NAVIGATION_BLOCKED' | null;
}

export function verifyBrowserActionUrl(
  currentUrl: string,
  rules: BrowserDomainRules,
  options: BrowserUrlOptions = {},
): BrowserActionUrlCheck {
  const info = urlInfo(currentUrl);
  const check = evaluateBrowserUrl(currentUrl, rules, options);
  return { info, blocked: check.allowed ? null : check.reason };
}

export function buildBrowserTypeScript(
  request: Pick<BrowserTypeRequest, 'selector' | 'text' | 'value' | 'clear'>,
): string {
  return `((selector, text, value, clear) => {
            const sensitiveAuto = new RegExp(${JSON.stringify(SENSITIVE_AUTOCOMPLETE_PATTERN.source)}, 'i');
            const sensitiveName = new RegExp(${JSON.stringify(SENSITIVE_FIELD_NAME_PATTERN.source)}, 'i');
            const find = () => {
              if (selector) return document.querySelector(selector);
              const nodes = Array.from(document.querySelectorAll('input,textarea'));
              return nodes.find((node) => ((node.placeholder || node.getAttribute('aria-label') || '').includes(text)));
            };
            const target = find();
            if (!target) return 'NOT_FOUND';
            const sensitive = target.tagName === 'INPUT' && (
              (target.getAttribute('type') || '').toLowerCase() === 'password' ||
              sensitiveAuto.test(target.getAttribute('autocomplete') || '') ||
              sensitiveName.test((target.getAttribute('name') || '') + ' ' + (target.id || ''))
            );
            if (sensitive) return 'SENSITIVE';
            target.focus();
            target.value = clear ? value : (target.value || '') + value;
            target.dispatchEvent(new Event('input', { bubbles: true }));
            target.dispatchEvent(new Event('change', { bubbles: true }));
            return 'OK';
          })(${JSON.stringify(request.selector ?? null)}, ${JSON.stringify(request.text ?? '')}, ${JSON.stringify(request.value)}, ${request.clear ? 'true' : 'false'})`;
}

export function interpretBrowserTypeResult(
  result: unknown,
  info: { domain: string; urlHash: string },
): BrowserActionResponse {
  if (result === 'SENSITIVE') return { ok: false, error: 'SENSITIVE_FIELD', ...info };
  return { ok: true, matched: result === 'OK', ...info };
}
