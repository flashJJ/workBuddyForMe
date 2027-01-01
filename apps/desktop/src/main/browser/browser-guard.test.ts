import { describe, expect, it, vi } from 'vitest';
import {
  attachBrowserDnsRequestGuard,
  evaluateBrowserUrl,
  evaluateBrowserUrlWithDns,
  isPrivateHost,
} from './browser-guard';

const OPEN = { allow: [], deny: [] };

describe('隔离网页 URL / 域名边界（v2.13 M5）', () => {
  it('仅允许 http/https；file/data/javascript 拒绝', () => {
    for (const url of ['file:///C:/secret.txt', 'data:text/html,hi', 'javascript:alert(1)']) {
      expect(evaluateBrowserUrl(url, OPEN)).toMatchObject({ allowed: false, reason: 'URL_REJECTED' });
    }
    expect(evaluateBrowserUrl('https://example.com', OPEN).allowed).toBe(true);
  });

  it('v7.38 P0-4：内嵌用户名或密码的凭据 URL 拒绝（即使域名在允许列表）', () => {
    for (const url of [
      'https://user:pass@example.com/page',
      'https://user@example.com/page',
      'http://:pass@api.example.com/',
    ]) {
      expect(evaluateBrowserUrl(url, { allow: ['example.com', 'api.example.com'], deny: [] }))
        .toMatchObject({ allowed: false, reason: 'URL_REJECTED' });
    }
    expect(evaluateBrowserUrl('https://example.com/page', OPEN).allowed).toBe(true);
  });

  it('回环 / 私网 / 链路本地地址拒绝', () => {
    for (const host of [
      'localhost',
      '127.0.0.1',
      '10.0.0.1',
      '172.16.0.1',
      '192.168.1.1',
      '169.254.169.254',
      '[::1]',
    ]) {
      expect(isPrivateHost(host)).toBe(true);
      expect(evaluateBrowserUrl(`http://${host}`, OPEN)).toMatchObject({
        allowed: false,
        reason: 'NAVIGATION_BLOCKED',
      });
    }
    expect(isPrivateHost('example.com')).toBe(false);
  });

  it('v7.70：IPv6 映射回环/私网等规范化字面量同样拒绝（堵住 [::ffff:7f00:1] 绕过）', () => {
    for (const host of [
      '[::ffff:127.0.0.1]',
      '[::ffff:7f00:1]',
      '[::ffff:10.0.0.1]',
      '[::ffff:a00:1]',
      '[::]',
      '[fc00::1]',
      '[fe80::1]',
    ]) {
      expect(isPrivateHost(host)).toBe(true);
    }
    expect(evaluateBrowserUrl('http://[::ffff:127.0.0.1]:11434/', OPEN)).toMatchObject({
      allowed: false,
      reason: 'NAVIGATION_BLOCKED',
    });
    expect(isPrivateHost('[2606:4700:4700::1111]')).toBe(false);
  });

  it('deny 优先；allow 非空时仅允许命中项；支持通配后缀', () => {
    const check = evaluateBrowserUrl('https://evil.example.com', {
      allow: ['*.example.com'],
      deny: ['evil.example.com'],
    });
    expect(check).toMatchObject({ allowed: false, reason: 'NAVIGATION_BLOCKED', domain: 'evil.example.com' });

    expect(
      evaluateBrowserUrl('https://other.com', { allow: ['example.com'], deny: [] }),
    ).toMatchObject({ allowed: false, reason: 'NAVIGATION_BLOCKED' });

    expect(
      evaluateBrowserUrl('https://api.example.com', { allow: ['*.example.com'], deny: [] }).allowed,
    ).toBe(true);
  });

  it('v7.70：DNS 解析级复核——公网解析放行，字面量 IP 不触发解析', async () => {
    const resolve = vi.fn(async () => ['93.184.216.34']);
    const allowed = await evaluateBrowserUrlWithDns('https://example.com/page', OPEN, resolve);
    expect(allowed.allowed).toBe(true);
    expect(resolve).toHaveBeenCalledWith('example.com');

    const literal = vi.fn(async () => ['93.184.216.34']);
    const blocked = await evaluateBrowserUrlWithDns('http://127.0.0.1:11434/', OPEN, literal);
    expect(blocked).toMatchObject({ allowed: false, reason: 'NAVIGATION_BLOCKED' });
    expect(literal).not.toHaveBeenCalled();
  });

  it('v7.70：域名解析到回环/私网/IPv4 映射 IPv6 一律拒绝', async () => {
    for (const address of [
      '127.0.0.1',
      '10.0.0.5',
      '192.168.1.10',
      '169.254.169.254',
      '::1',
      '::ffff:7f00:1',
      'fc00::1',
    ]) {
      const check = await evaluateBrowserUrlWithDns(
        'https://localtest.me/',
        OPEN,
        async () => [address],
      );
      expect(check).toMatchObject({
        allowed: false,
        reason: 'NAVIGATION_BLOCKED',
        domain: 'localtest.me',
      });
    }
  });

  it('v7.70：多地址混入私网、解析失败、空结果、非 IP 结果均 fail-closed', async () => {
    const cases: Array<() => Promise<readonly string[]>> = [
      async () => ['93.184.216.34', '127.0.0.1'],
      async () => [],
      async () => ['not-an-ip'],
      async () => { throw new Error('ENOTFOUND'); },
    ];
    for (const resolve of cases) {
      await expect(evaluateBrowserUrlWithDns('https://example.com/', OPEN, resolve))
        .resolves.toMatchObject({ allowed: false, reason: 'NAVIGATION_BLOCKED', domain: 'example.com' });
    }
  });

  it('v7.70：会话主框架请求守卫放行公网、取消并记录解析到私网的域名', async () => {
    type Listener = (
      details: { url: string },
      callback: (response: { cancel?: boolean }) => void,
    ) => void;
    const registered: Array<{ filter: { urls: string[]; types: string[] }; listener: Listener }> = [];
    const ses = {
      webRequest: {
        onBeforeRequest: (filter: { urls: string[]; types: string[] }, listener: Listener) => {
          registered.push({ filter, listener });
        },
      },
    };
    const blocked: unknown[] = [];
    attachBrowserDnsRequestGuard(
      ses,
      OPEN,
      (item) => blocked.push(item),
      async (host) => (host === 'localtest.me' ? ['127.0.0.1'] : ['93.184.216.34']),
    );
    expect(registered).toHaveLength(1);
    expect(registered[0]!.filter.types).toEqual(['mainFrame']);
    const listener = registered[0]!.listener;
    const allowResponse = await new Promise<{ cancel?: boolean }>((resolveCb) => {
      listener({ url: 'https://example.com/' }, resolveCb);
    });
    expect(allowResponse).toEqual({});
    const cancelResponse = await new Promise<{ cancel?: boolean }>((resolveCb) => {
      listener({ url: 'https://localtest.me/' }, resolveCb);
    });
    expect(cancelResponse).toEqual({ cancel: true });
    expect(blocked).toEqual([{ reason: 'NAVIGATION_BLOCKED', domain: 'localtest.me' }]);
  });

  it('E2E/本地夹具：WBFM_FETCH_ALLOW_PRIVATE 放行选项仅显式开启时允许私网字面量与私网解析', async () => {
    // 默认（未传 allowPrivate）仍 fail-closed —— 既有断言已覆盖；这里验证显式放行路径
    expect(evaluateBrowserUrl('http://127.0.0.1:58048/test-page', OPEN, { allowPrivate: true }).allowed).toBe(true);
    await expect(
      evaluateBrowserUrlWithDns('http://lvh.me:58048/test-page', OPEN, async () => ['127.0.0.1'], {
        allowPrivate: true,
      }),
    ).resolves.toMatchObject({ allowed: true, domain: 'lvh.me' });
    // 非 IP 解析结果即使放行私网也保持 fail-closed
    await expect(
      evaluateBrowserUrlWithDns('https://example.com/', OPEN, async () => ['not-an-ip'], { allowPrivate: true }),
    ).resolves.toMatchObject({ allowed: false, reason: 'NAVIGATION_BLOCKED' });
  });
});
