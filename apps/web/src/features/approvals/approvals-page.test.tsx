// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { WorkApproval } from '@wbfm/shared';
import { renderWithProviders } from '@/test/render';
import { ApprovalsPage } from './approvals-page';

const api = vi.hoisted(() => ({ apiGet: vi.fn(), apiPost: vi.fn() }));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet: api.apiGet, apiPost: api.apiPost };
});

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: vi.fn() }),
}));

function approval(
  id: string,
  source: WorkApproval['source'],
  title: string,
  overrides: Partial<WorkApproval> = {},
): WorkApproval {
  return {
    id,
    source,
    title,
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

describe('审批中心：待审批计数与来源筛选（2027-01-02）', () => {
  beforeEach(() => {
    api.apiGet.mockReset();
    api.apiPost.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('显示待审批计数与仅存在来源的筛选；筛选后计数仍为总数，来源清空自动回到全部', async () => {
    const tool = approval('a-tool', 'tool', '工具审批');
    const flow1 = approval('a-flow-1', 'flow', '流程审批一');
    const flow2 = approval('a-flow-2', 'flow', '流程审批二');
    api.apiGet
      .mockResolvedValueOnce({ approvals: [tool, flow1, flow2] })
      .mockResolvedValueOnce({ approvals: [tool] });
    renderWithProviders(<ApprovalsPage />);

    await waitFor(() =>
      expect(screen.getByTestId('approvals-count')).toHaveTextContent('3 项待审批'),
    );
    expect(screen.getByTestId('approval-a-tool')).toBeInTheDocument();
    expect(screen.getByTestId('approval-a-flow-1')).toBeInTheDocument();
    expect(screen.getByTestId('approval-a-flow-2')).toBeInTheDocument();

    const allChip = screen.getByTestId('approval-filter-all');
    const flowChip = screen.getByTestId('approval-filter-flow');
    expect(allChip).toHaveTextContent('全部');
    expect(allChip).toHaveTextContent('3');
    expect(flowChip).toHaveTextContent('流程审批');
    expect(flowChip).toHaveTextContent('2');
    expect(screen.queryByTestId('approval-filter-desktop')).not.toBeInTheDocument();
    expect(allChip).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(flowChip);
    expect(flowChip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.queryByTestId('approval-a-tool')).not.toBeInTheDocument();
    expect(screen.getByTestId('approval-a-flow-1')).toBeInTheDocument();
    expect(screen.getByTestId('approval-a-flow-2')).toBeInTheDocument();
    expect(screen.getByTestId('approvals-count')).toHaveTextContent('3 项待审批');

    // 刷新后流程来源清空：筛选自动回到「全部」，工具审批可见
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    await waitFor(() => expect(screen.getByTestId('approval-a-tool')).toBeInTheDocument());
    await waitFor(() =>
      expect(screen.queryByTestId('approval-filter-flow')).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('approval-filter-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('approvals-count')).toHaveTextContent('1 项待审批');
  });

  it('搜索/排序与组合筛选：多字段搜索、结果计数、到期/最新排序、无匹配清空与计数保持总数', async () => {
    const alpha = approval('a-alpha', 'tool', '部署生产审批', {
      argsSummary: 'target=prod cluster=alpha',
      createdAt: '2027-01-02T01:00:00.000Z',
      expiresAt: '2027-01-02T05:00:00.000Z',
    });
    const beta = approval('a-beta', 'flow', '发布评审', {
      argsSummary: 'target=staging',
      createdAt: '2027-01-02T03:00:00.000Z',
      expiresAt: '2027-01-02T04:00:00.000Z',
    });
    const gamma = approval('a-gamma', 'desktop', '桌面写入', {
      actionSummary: 'click 保存按钮',
      createdAt: '2027-01-02T02:00:00.000Z',
    });
    const delta = approval('a-delta', 'subagent', '外部代理请求', {
      runId: 'run-delta-42',
      createdAt: '2027-01-02T04:00:00.000Z',
      expiresAt: '2027-01-02T06:00:00.000Z',
    });
    api.apiGet.mockResolvedValueOnce({ approvals: [alpha, beta, gamma, delta] });
    renderWithProviders(<ApprovalsPage />);

    await waitFor(() =>
      expect(screen.getByTestId('approvals-count')).toHaveTextContent('4 项待审批'),
    );
    const visibleIds = () =>
      screen.getAllByTestId(/^approval-a-/).map((item) => item.getAttribute('data-testid'));
    expect(screen.getByTestId('approval-result-count')).toHaveTextContent('显示 4 / 4 项');

    fireEvent.change(screen.getByTestId('approval-search'), { target: { value: 'prod alpha' } });
    expect(visibleIds()).toEqual(['approval-a-alpha']);
    expect(screen.getByTestId('approval-result-count')).toHaveTextContent('显示 1 / 4 项');
    expect(screen.getByTestId('approvals-count')).toHaveTextContent('4 项待审批');

    fireEvent.click(screen.getByTestId('approval-search-clear'));
    expect(visibleIds()).toHaveLength(4);
    fireEvent.click(screen.getByTestId('approval-filter-tool'));
    fireEvent.change(screen.getByTestId('approval-search'), { target: { value: '发布' } });
    expect(screen.getByTestId('approval-filtered-empty')).toBeInTheDocument();
    expect(screen.queryByTestId('approval-a-alpha')).not.toBeInTheDocument();
    expect(screen.getByTestId('approval-result-count')).toHaveTextContent('显示 0 / 4 项');

    fireEvent.click(screen.getByTestId('approval-clear-filters'));
    await waitFor(() => expect(visibleIds()).toHaveLength(4));
    expect(screen.getByTestId('approval-filter-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('approval-search')).toHaveValue('');

    fireEvent.change(screen.getByTestId('approval-sort'), { target: { value: 'expiry' } });
    expect(visibleIds()).toEqual([
      'approval-a-beta',
      'approval-a-alpha',
      'approval-a-delta',
      'approval-a-gamma',
    ]);
    fireEvent.change(screen.getByTestId('approval-sort'), { target: { value: 'newest' } });
    expect(visibleIds()).toEqual([
      'approval-a-delta',
      'approval-a-beta',
      'approval-a-gamma',
      'approval-a-alpha',
    ]);
    fireEvent.change(screen.getByTestId('approval-sort'), { target: { value: 'default' } });
    expect(visibleIds()).toEqual([
      'approval-a-alpha',
      'approval-a-beta',
      'approval-a-gamma',
      'approval-a-delta',
    ]);
  });

  it('到期提示：临期/过期徽标、本地化时间与相对倒计时、页头汇总与非法时间回退', async () => {
    const now = Date.now();
    const soon = approval('a-soon', 'tool', '即将到期审批', {
      expiresAt: new Date(now + 45 * 60_000 + 50_000).toISOString(),
    });
    const later = approval('a-later', 'flow', '稍后到期审批', {
      expiresAt: new Date(now + 5 * 3_600_000 + 30 * 60_000 + 50_000).toISOString(),
    });
    const expired = approval('a-expired', 'desktop', '已过期审批', {
      expiresAt: new Date(now - 2 * 3_600_000 - 50_000).toISOString(),
    });
    const invalid = approval('a-invalid', 'subagent', '无效有效期审批', {
      expiresAt: 'not-a-date',
    });
    api.apiGet.mockResolvedValueOnce({ approvals: [soon, later, expired, invalid] });
    renderWithProviders(<ApprovalsPage />);

    await waitFor(() =>
      expect(screen.getByTestId('approvals-count')).toHaveTextContent('4 项待审批'),
    );
    expect(screen.getByTestId('approvals-expiring-count')).toHaveTextContent('1 项即将到期');
    expect(screen.getByTestId('approvals-expired-count')).toHaveTextContent('1 项已过期');

    const soonRow = screen.getByTestId('approval-expiry-a-soon');
    expect(soonRow).toHaveTextContent('有效期至：');
    expect(soonRow).toHaveTextContent(/剩余 45 分钟/);
    expect(soonRow).not.toHaveTextContent(soon.expiresAt!);
    expect(screen.getByTestId('approval-expiring-badge-a-soon')).toHaveTextContent('即将到期');
    expect(screen.queryByTestId('approval-expiring-badge-a-later')).not.toBeInTheDocument();
    expect(screen.getByTestId('approval-expiry-a-later')).toHaveTextContent('剩余 5 小时');
    expect(screen.getByTestId('approval-expired-badge-a-expired')).toHaveTextContent('已过期');
    expect(screen.getByTestId('approval-expiry-a-expired')).toHaveTextContent('已过期 2 小时');
    expect(screen.getByTestId('approval-expiry-a-invalid')).toHaveTextContent('not-a-date');
    expect(screen.queryByTestId('approval-expiring-badge-a-invalid')).not.toBeInTheDocument();
    expect(screen.queryByTestId('approval-expired-badge-a-invalid')).not.toBeInTheDocument();
  });
});
