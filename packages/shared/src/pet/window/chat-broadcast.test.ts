import { describe, expect, it } from 'vitest';
import { chatBroadcastMessageSchema } from './chat-broadcast';

const valid = {
  type: 'conversation-updated' as const,
  conversationId: 'conv-1',
  kind: 'pet' as const,
  reason: 'message' as const,
  at: 1_796_000_000_000,
};

describe('v6.4 M0：跨窗广播契约', () => {
  it('合法消息通过', () => {
    expect(chatBroadcastMessageSchema.safeParse(valid).success).toBe(true);
    expect(
      chatBroadcastMessageSchema.safeParse({ ...valid, reason: 'stopped', kind: 'work' }).success,
    ).toBe(true);
  });

  it('拒绝未知 type/reason/kind 与多余字段', () => {
    expect(chatBroadcastMessageSchema.safeParse({ ...valid, type: 'other' }).success).toBe(false);
    expect(chatBroadcastMessageSchema.safeParse({ ...valid, reason: 'refresh' }).success).toBe(false);
    expect(chatBroadcastMessageSchema.safeParse({ ...valid, kind: 'pet-chat' }).success).toBe(false);
    expect(chatBroadcastMessageSchema.safeParse({ ...valid, payload: {} }).success).toBe(false);
  });

  it('拒绝缺失会话 id 或负时间', () => {
    expect(chatBroadcastMessageSchema.safeParse({ ...valid, conversationId: '' }).success).toBe(false);
    expect(chatBroadcastMessageSchema.safeParse({ ...valid, at: -1 }).success).toBe(false);
  });
});
