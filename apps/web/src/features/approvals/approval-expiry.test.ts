import { describe, expect, it } from 'vitest';
import type { WorkApproval } from '@wbfm/shared';
import {
  EXPIRY_SOON_WINDOW_MS,
  countApprovalExpiries,
  describeApprovalExpiry,
  formatApprovalExpiryTime,
} from './approval-expiry';

const NOW = Date.parse('2027-01-02T12:00:00.000Z');
const at = (offsetMs: number) => new Date(NOW + offsetMs).toISOString();

function approval(id: string, expiresAt: string | null): WorkApproval {
  return {
    id,
    source: 'tool',
    title: `审批 ${id}`,
    tool: null,
    permission: null,
    argsSummary: null,
    runId: null,
    conversationId: null,
    createdAt: '2027-01-02T00:00:00.000Z',
    expiresAt,
    deepLink: '/approvals',
  };
}

describe('审批到期时间模型（2027-01-02）', () => {
  it('状态划分：none/invalid/normal/soon/expired 与边界（恰好 1 小时为 soon）', () => {
    expect(describeApprovalExpiry(null, NOW)).toEqual({
      status: 'none',
      absoluteMs: null,
      remainingMs: null,
      relative: null,
    });
    expect(describeApprovalExpiry('not-a-date', NOW)).toEqual({
      status: 'invalid',
      absoluteMs: null,
      remainingMs: null,
      relative: null,
    });
    expect(describeApprovalExpiry(at(EXPIRY_SOON_WINDOW_MS + 1), NOW).status).toBe('normal');
    expect(describeApprovalExpiry(at(EXPIRY_SOON_WINDOW_MS), NOW).status).toBe('soon');
    expect(describeApprovalExpiry(at(-1), NOW).status).toBe('expired');
  });

  it('相对时长：分钟/小时/天向下取整，过期带 expired 标记，不足 1 分钟按 1 分钟', () => {
    expect(describeApprovalExpiry(at(45 * 60_000), NOW)).toMatchObject({
      status: 'soon',
      remainingMs: 45 * 60_000,
      relative: { expired: false, unit: 'minute', count: 45 },
    });
    expect(describeApprovalExpiry(at(59 * 60_000 + 59_000), NOW).relative).toEqual({
      expired: false,
      unit: 'minute',
      count: 59,
    });
    expect(describeApprovalExpiry(at(60 * 60_000), NOW).relative).toEqual({
      expired: false,
      unit: 'hour',
      count: 1,
    });
    expect(describeApprovalExpiry(at(5 * 3_600_000 + 30 * 60_000), NOW).relative).toEqual({
      expired: false,
      unit: 'hour',
      count: 5,
    });
    expect(describeApprovalExpiry(at(24 * 3_600_000), NOW).relative).toEqual({
      expired: false,
      unit: 'day',
      count: 1,
    });
    expect(describeApprovalExpiry(at(-30_000), NOW)).toMatchObject({
      status: 'expired',
      relative: { expired: true, unit: 'minute', count: 1 },
    });
    expect(describeApprovalExpiry(at(-2 * 3_600_000 - 1_000), NOW).relative).toEqual({
      expired: true,
      unit: 'hour',
      count: 2,
    });
  });

  it('页头汇总只统计 soon/expired；本地化时间不返回原始 ISO', () => {
    const summary = countApprovalExpiries(
      [
        approval('soon', at(30 * 60_000)),
        approval('expired', at(-2 * 3_600_000)),
        approval('normal', at(5 * 3_600_000)),
        approval('none', null),
        approval('invalid', 'bad'),
      ],
      NOW,
    );
    expect(summary).toEqual({ soon: 1, expired: 1 });

    const en = formatApprovalExpiryTime(NOW, 'en-US');
    expect(en).toContain('2027');
    expect(en).not.toBe('2027-01-02T12:00:00.000Z');
    expect(formatApprovalExpiryTime(NOW, 'zh-CN')).toContain('2027');
  });
});
