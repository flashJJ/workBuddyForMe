import { describe, expect, it } from 'vitest';
import { PET_CHAT_WINDOW_HOST, parsePetChatHost } from './chat-window';

describe('v6.4 M0：私聊窗 query 契约', () => {
  it('只识别精确的 pet-window', () => {
    expect(parsePetChatHost(PET_CHAT_WINDOW_HOST)).toBe('pet-window');
    expect(parsePetChatHost('pet-window ')).toBeNull();
    expect(parsePetChatHost('PET-WINDOW')).toBeNull();
    expect(parsePetChatHost('other')).toBeNull();
  });

  it('缺省/空值回落 v6.3 主窗模式', () => {
    expect(parsePetChatHost(null)).toBeNull();
    expect(parsePetChatHost(undefined)).toBeNull();
    expect(parsePetChatHost('')).toBeNull();
  });
});
