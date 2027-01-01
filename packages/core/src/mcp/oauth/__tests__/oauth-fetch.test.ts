import { describe, expect, it, vi } from 'vitest';
import {
  createOAuthFetch,
  isOAuthLocalAllowed,
  oauthAllowLocalHost,
} from '../oauth-fetch';

const ok = () => new Response('{}', { status: 200 });

describe('v7.70 SEC-05 MCP OAuth 出站策略', () => {
  it('oauthAllowLocalHost：回环/内网/同 host 允许，公网与非法 URL 严格', () => {
    expect(oauthAllowLocalHost('http://127.0.0.1:9000/mcp')).toBe('127.0.0.1');
    expect(oauthAllowLocalHost('http://localhost:9000/mcp')).toBe('localhost');
    expect(oauthAllowLocalHost('http://192.168.1.5:9000/mcp')).toBe('192.168.1.5');
    expect(oauthAllowLocalHost('https://mcp.example.com/mcp')).toBeNull();
    expect(oauthAllowLocalHost('not a url')).toBeNull();
  });

  it('isOAuthLocalAllowed：仅回环或与 MCP 同 host 放行，严格模式全部拒绝', () => {
    expect(isOAuthLocalAllowed('http://127.0.0.1:9000/x', '127.0.0.1')).toBe(true);
    expect(isOAuthLocalAllowed('http://localhost:9000/x', '192.168.1.5')).toBe(true);
    expect(isOAuthLocalAllowed('https://local.test:9000/x', 'local.test')).toBe(true);
    expect(isOAuthLocalAllowed('https://auth.example.com/x', '127.0.0.1')).toBe(false);
    expect(isOAuthLocalAllowed('http://127.0.0.1:9000/x', null)).toBe(false);
    expect(isOAuthLocalAllowed('not a url', '127.0.0.1')).toBe(false);
  });

  it('createOAuthFetch：本地/同 host 走本地 pinned fetch，其余与严格模式走公网 pinned fetch', async () => {
    const publicFetch = vi.fn(async () => ok());
    const localFetch = vi.fn(async () => ok());
    const overrides = {
      publicFetch: publicFetch as unknown as typeof fetch,
      localFetch: localFetch as unknown as typeof fetch,
    };

    const localOAuth = createOAuthFetch('mcp.local', overrides);
    await localOAuth('http://127.0.0.1:9000/meta');
    await localOAuth('http://localhost:9000/meta');
    await localOAuth('http://mcp.local:9000/meta');
    await localOAuth('https://auth.example.com/meta');
    expect(localFetch).toHaveBeenCalledTimes(3);
    expect(publicFetch).toHaveBeenCalledTimes(1);

    const strictOAuth = createOAuthFetch(null, overrides);
    await strictOAuth('http://127.0.0.1:9000/meta');
    expect(publicFetch).toHaveBeenCalledTimes(2);
    expect(localFetch).toHaveBeenCalledTimes(3);
  });
});
