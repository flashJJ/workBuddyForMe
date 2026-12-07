import { describe, expect, it } from 'vitest';
import { petChatWorkbenchPath } from './pet-chat-navigation';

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
});
