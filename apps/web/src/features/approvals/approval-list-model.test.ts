import { describe, expect, it } from 'vitest';
import type { WorkApproval } from '@wbfm/shared';
import {
  countApprovalSources,
  filterAndSortApprovals,
  matchesApprovalQuery,
  sortApprovals,
} from './approval-list-model';

function approval(id: string, overrides: Partial<WorkApproval> = {}): WorkApproval {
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
    expiresAt: null,
    deepLink: '/approvals',
    ...overrides,
  };
}

describe('审批列表模型（搜索/来源/排序，2027-01-02）', () => {
  const alpha = approval('alpha', {
    source: 'tool',
    title: '部署生产审批',
    tool: 'shell.exec',
    argsSummary: 'target=prod cluster=alpha',
    runId: 'run-alpha-1',
    createdAt: '2027-01-02T01:00:00.000Z',
    expiresAt: '2027-01-02T05:00:00.000Z',
  });
  const beta = approval('beta', {
    source: 'flow',
    title: '发布评审',
    bindingSummary: 'staging 工作流',
    argsSummary: 'target=staging',
    createdAt: '2027-01-02T03:00:00.000Z',
    expiresAt: '2027-01-02T04:00:00.000Z',
  });
  const gamma = approval('gamma', {
    source: 'desktop',
    title: '桌面写入',
    actionSummary: 'click 保存按钮',
    createdAt: '2027-01-02T02:00:00.000Z',
    expiresAt: null,
  });
  const delta = approval('delta', {
    source: 'subagent',
    title: '外部代理请求',
    runId: 'run-delta-42',
    createdAt: '2027-01-02T04:00:00.000Z',
    expiresAt: '2027-01-02T06:00:00.000Z',
  });
  const all = [alpha, beta, gamma, delta];

  it('多词 AND 搜索覆盖标题/工具/参数/绑定/动作/运行 ID；大小写不敏感，空白查询全匹配', () => {
    expect(matchesApprovalQuery(alpha, '')).toBe(true);
    expect(matchesApprovalQuery(alpha, '   ')).toBe(true);
    expect(matchesApprovalQuery(alpha, '生产')).toBe(true);
    expect(matchesApprovalQuery(alpha, 'SHELL.EXEC')).toBe(true);
    expect(matchesApprovalQuery(alpha, 'prod alpha')).toBe(true);
    expect(matchesApprovalQuery(alpha, 'prod beta')).toBe(false);
    expect(matchesApprovalQuery(beta, 'staging 工作流')).toBe(true);
    expect(matchesApprovalQuery(gamma, '保存按钮')).toBe(true);
    expect(matchesApprovalQuery(delta, 'RUN-DELTA-42')).toBe(true);
  });

  it('来源 + 搜索 + 排序组合；来源计数基于全部待审批', () => {
    expect(countApprovalSources(all)).toEqual({ tool: 1, flow: 1, desktop: 1, subagent: 1 });
    expect(filterAndSortApprovals(all, { source: 'all', query: '', sort: 'default' })).toEqual(all);
    expect(
      filterAndSortApprovals(all, { source: 'all', query: 'target', sort: 'expiry' }).map(
        (item) => item.id,
      ),
    ).toEqual(['beta', 'alpha']);
    expect(
      filterAndSortApprovals(all, { source: 'desktop', query: '保存', sort: 'default' }).map(
        (item) => item.id,
      ),
    ).toEqual(['gamma']);
    expect(
      filterAndSortApprovals(all, { source: 'flow', query: '部署', sort: 'default' }),
    ).toEqual([]);
  });

  it('到期排序：最快到期在前，无有效期/非法时间置后；默认顺序与最新创建排序正确', () => {
    expect(sortApprovals(all, 'default')).toEqual(all);
    expect(sortApprovals(all, 'expiry').map((item) => item.id)).toEqual([
      'beta',
      'alpha',
      'delta',
      'gamma',
    ]);
    expect(sortApprovals(all, 'newest').map((item) => item.id)).toEqual([
      'delta',
      'beta',
      'gamma',
      'alpha',
    ]);

    const invalid = [
      approval('bad-expiry', { expiresAt: 'not-a-date', createdAt: '2027-01-02T00:00:00.000Z' }),
      approval('ok', { expiresAt: '2027-01-02T02:00:00.000Z', createdAt: 'bad' }),
    ];
    expect(sortApprovals(invalid, 'expiry').map((item) => item.id)).toEqual(['ok', 'bad-expiry']);
    expect(sortApprovals(invalid, 'newest').map((item) => item.id)).toEqual(['bad-expiry', 'ok']);
  });
});
