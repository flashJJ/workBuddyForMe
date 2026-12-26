import { describe, expect, it, vi } from 'vitest';
import { attachAppOriginGuard, isAppOriginUrl, type AppOriginNavigateEvent } from './app-origin-guard';

const base = 'http://127.0.0.1:51234';

describe('桌面窗口同源导航守卫（v7.38 P0-3）', () => {
  it('仅接受同 origin；外站、不同端口、非法 URL 与非 http 协议均拒绝', () => {
    expect(isAppOriginUrl('http://127.0.0.1:51234/chat?pet=1', base)).toBe(true);
    expect(isAppOriginUrl('http://127.0.0.1:51234/stage', base)).toBe(true);
    expect(isAppOriginUrl('http://127.0.0.1:9999/chat', base)).toBe(false);
    expect(isAppOriginUrl('https://evil.example/chat', base)).toBe(false);
    expect(isAppOriginUrl('file:///C:/secret.html', base)).toBe(false);
    expect(isAppOriginUrl('not a url', base)).toBe(false);
  });

  it('will-navigate 上阻断外站并放行同源', () => {
    const handlers: Array<(event: AppOriginNavigateEvent) => void> = [];
    attachAppOriginGuard({ on: (_event, cb) => handlers.push(cb) }, base);
    const prevent = vi.fn();
    handlers[0]!({ preventDefault: prevent, url: 'https://evil.example/' });
    expect(prevent).toHaveBeenCalledTimes(1);
    handlers[0]!({ preventDefault: prevent, url: `${base}/settings` });
    expect(prevent).toHaveBeenCalledTimes(1);
  });
});
