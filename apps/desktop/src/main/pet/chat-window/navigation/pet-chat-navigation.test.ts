import { describe, expect, it, vi } from 'vitest';
import { petChatWorkbenchPath, registerPetChatNavigation, type PetChatNavigateEvent } from './pet-chat-navigation';

const boot = { url: 'http://127.0.0.1:42337' };

describe('petChatWorkbenchPath', () => {
  it('转交同源工作台路径并保留 query/hash', () => {
    expect(petChatWorkbenchPath('http://127.0.0.1:42337/meetings?active=1#recent', boot))
      .toBe('/meetings?active=1#recent');
  });

  it('允许聊天与桌宠路由自身导航', () => {
    expect(petChatWorkbenchPath('http://127.0.0.1:42337/chat?pet=1&host=pet-window', boot)).toBeNull();
    expect(petChatWorkbenchPath('http://127.0.0.1:42337/pet?model=feibi', boot)).toBeNull();
  });

  it('拒绝外站和非法 URL', () => {
    expect(petChatWorkbenchPath('https://evil.example/meetings', boot)).toBeNull();
    expect(petChatWorkbenchPath('not a url', boot)).toBeNull();
  });

  it('按 Electron 详情对象只拦截主框架工作台导航', () => {
    const handlers: Array<(event: PetChatNavigateEvent) => void> = [];
    const focusMain = vi.fn();
    registerPetChatNavigation({ on: (_event, cb) => handlers.push(cb) }, boot, focusMain);
    const prevent = vi.fn();
    const emit = (url: string, isMainFrame: boolean) => handlers[0]!({ preventDefault: prevent, url, isMainFrame });
    emit('http://127.0.0.1:42337/meetings?active=1#recent', true);
    expect(prevent).toHaveBeenCalledTimes(1);
    expect(focusMain).toHaveBeenCalledWith('/meetings?active=1#recent');
    emit('http://127.0.0.1:42337/meetings', false);
    emit('http://127.0.0.1:42337/chat?pet=1', true);
    expect(prevent).toHaveBeenCalledTimes(1);
  });

  it('外站主框架导航被阻断且不转交主窗（v7.38 P0-3）', () => {
    const handlers: Array<(event: PetChatNavigateEvent) => void> = [];
    const focusMain = vi.fn();
    registerPetChatNavigation({ on: (_event, cb) => handlers.push(cb) }, boot, focusMain);
    const prevent = vi.fn();
    const emit = (url: string, isMainFrame: boolean) => handlers[0]!({ preventDefault: prevent, url, isMainFrame });
    emit('https://evil.example/phish', true);
    expect(prevent).toHaveBeenCalledTimes(1);
    expect(focusMain).not.toHaveBeenCalled();
    // 同源不同端口的主框架导航阻断；子框架导航不拦截（由页面/既有策略处理）
    emit('http://127.0.0.1:9999/other-port', true);
    expect(prevent).toHaveBeenCalledTimes(2);
    emit('https://evil.example/frame', false);
    expect(prevent).toHaveBeenCalledTimes(2);
  });
});
