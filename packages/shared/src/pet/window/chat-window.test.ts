import { describe, expect, it } from 'vitest';
import { PET_CHAT_WINDOW_HOST, parsePetChatHost } from './chat-window';
import {
  PET_CHAT_CLOSE_CHANNEL,
  PET_CHAT_FOCUS_MAIN_CHANNEL,
  PET_CHAT_MINIMIZE_CHANNEL,
  PET_CHAT_OPEN_CHANNEL,
  sanitizeAppPath,
} from './chat-window-ipc';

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

  it('深链只接受站内绝对路径，拒绝协议相对 URL 与反斜杠', () => {
    expect(sanitizeAppPath('/meetings?active=1#recent')).toBe('/meetings?active=1#recent');
    expect(sanitizeAppPath('//evil.example')).toBeUndefined();
    expect(sanitizeAppPath('\\evil.example')).toBeUndefined();
    expect(sanitizeAppPath('https://evil.example')).toBeUndefined();
    expect(sanitizeAppPath(42)).toBeUndefined();
  });

  it('私聊窗 IPC 通道保持 pet-chat 前缀且互不重复', () => {
    const channels = [
      PET_CHAT_OPEN_CHANNEL,
      PET_CHAT_CLOSE_CHANNEL,
      PET_CHAT_MINIMIZE_CHANNEL,
      PET_CHAT_FOCUS_MAIN_CHANNEL,
    ];
    expect(new Set(channels).size).toBe(channels.length);
    for (const channel of channels) expect(channel.startsWith('pet-chat:')).toBe(true);
  });
});
