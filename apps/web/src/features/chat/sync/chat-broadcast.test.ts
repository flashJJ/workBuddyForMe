import { describe, expect, it } from 'vitest';
import { buildChatBroadcast, parseChatBroadcast, shouldRefreshMessages } from './chat-broadcast';

const VALID = {
  type: 'conversation-updated',
  conversationId: 'conv-1',
  kind: 'pet',
  reason: 'message',
  at: 1700000000000,
} as const;

describe('v6.4 M3：跨窗广播纯函数', () => {
  it('合法消息解析成功', () => {
    expect(parseChatBroadcast(VALID)).toEqual(VALID);
  });

  it('未知 reason、多余字段、错误类型一律拒绝', () => {
    expect(parseChatBroadcast({ ...VALID, reason: 'focus' })).toBeNull();
    expect(parseChatBroadcast({ ...VALID, extra: true })).toBeNull();
    expect(parseChatBroadcast({ ...VALID, kind: 'other' })).toBeNull();
    expect(parseChatBroadcast({ ...VALID, conversationId: '' })).toBeNull();
    expect(parseChatBroadcast(null)).toBeNull();
  });

  it('只有同会话才刷新消息', () => {
    expect(shouldRefreshMessages(VALID, 'conv-1')).toBe(true);
    expect(shouldRefreshMessages(VALID, 'conv-2')).toBe(false);
    expect(shouldRefreshMessages(VALID, null)).toBe(false);
  });

  it('发送构造固定 type 并带时间戳', () => {
    const message = buildChatBroadcast({ conversationId: 'c1', kind: 'work', reason: 'stopped' });
    expect(message.type).toBe('conversation-updated');
    expect(message.reason).toBe('stopped');
    expect(message.at).toBeGreaterThan(0);
  });
});
