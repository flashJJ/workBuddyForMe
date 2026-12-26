import { describe, expect, it } from 'vitest';
import {
  buildBrowserTypeScript,
  interpretBrowserTypeResult,
  verifyBrowserActionUrl,
} from './browser-action-guard';

const OPEN = { allow: [], deny: [] };

describe('隔离网页动作侧守卫（v7.38 P0-4）', () => {
  it('动作前按当前 URL 复核：合法放行，凭据 URL / 私网 / deny 域名阻断', () => {
    const ok = verifyBrowserActionUrl('https://example.com/form', OPEN);
    expect(ok.blocked).toBeNull();
    expect(ok.info.domain).toBe('example.com');

    expect(verifyBrowserActionUrl('https://user:pass@example.com/form', OPEN).blocked).toBe('URL_REJECTED');
    expect(verifyBrowserActionUrl('http://127.0.0.1/admin', OPEN).blocked).toBe('NAVIGATION_BLOCKED');
    expect(verifyBrowserActionUrl('https://evil.example/x', { allow: [], deny: ['evil.example'] }).blocked)
      .toBe('NAVIGATION_BLOCKED');
  });

  it('browser_type 注入脚本在聚焦/写值前拦截敏感字段', () => {
    const script = buildBrowserTypeScript({
      selector: 'input[type=password]',
      text: undefined,
      value: 'secret',
      clear: true,
    });
    expect(script).toContain("return 'SENSITIVE'");
    expect(script).toContain("return 'NOT_FOUND'");
    expect(script).toContain('current-password');
    expect(script).toContain('cc-number');
    expect(script.indexOf("return 'SENSITIVE'")).toBeLessThan(script.indexOf('target.focus()'));
    expect(script).toContain('"secret"');
  });

  it('type 结果映射：SENSITIVE 返回 SENSITIVE_FIELD，OK/NOT_FOUND 映射 matched', () => {
    const info = { domain: 'example.com', urlHash: 'h' };
    expect(interpretBrowserTypeResult('SENSITIVE', info)).toEqual({
      ok: false, error: 'SENSITIVE_FIELD', ...info,
    });
    expect(interpretBrowserTypeResult('OK', info)).toEqual({ ok: true, matched: true, ...info });
    expect(interpretBrowserTypeResult('NOT_FOUND', info)).toEqual({ ok: true, matched: false, ...info });
  });
});
