import { describe, expect, it } from 'vitest';
import { meetingTurnSchema } from '../meeting';

describe('meetingTurnSchema v6.19 协议边界', () => {
  it('trim 内容并允许旧客户端省略 requestId', () => {
    expect(meetingTurnSchema.parse({ content: '  请 A 发言  ' })).toEqual({ content: '请 A 发言' });
  });

  it('接受 8–100 字符的 clientRequestId', () => {
    expect(meetingTurnSchema.parse({ content: '继续', clientRequestId: '12345678' }).clientRequestId)
      .toBe('12345678');
    expect(meetingTurnSchema.parse({ content: '继续', clientRequestId: 'x'.repeat(100) }).clientRequestId)
      .toHaveLength(100);
  });

  it('拒绝过短、过长 requestId 与空白内容', () => {
    expect(meetingTurnSchema.safeParse({ content: '继续', clientRequestId: 'short' }).success).toBe(false);
    expect(meetingTurnSchema.safeParse({ content: '继续', clientRequestId: 'x'.repeat(101) }).success).toBe(false);
    expect(meetingTurnSchema.safeParse({ content: '   ', clientRequestId: '12345678' }).success).toBe(false);
  });
});
