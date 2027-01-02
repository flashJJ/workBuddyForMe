// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { WorkApproval } from '@wbfm/shared';
import { renderWithProviders } from '@/test/render';
import { ApprovalsPage } from '../approvals-page';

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
  expiresAt: string | null,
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
    expiresAt,
    deepLink: '/approvals',
  };
}

describe('审批到期汇总点击筛选（2027-01-02）', () => {
  beforeEach(() => {
    api.apiGet.mockReset();
    api.apiPost.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('点击已过期/即将到期徽标筛选并再次取消，与来源/搜索组合，清除后恢复全部', async () => {
    const now = Date.now();
    const expired = approval(
      'a-expired',
      'tool',
      '已过期审批',
      new Date(now - 2 * 3_600_000 - 50_000).toISOString(),
    );
    const soon = approval(
      'a-soon',
      'flow',
      '即将到期审批',
      new Date(now + 45 * 60_000 + 50_000).toISOString(),
    );
    const normal = approval(
      'a-normal',
      'desktop',
      '稍后到期审批',
      new Date(now + 5 * 3_600_000 + 50_000).toISOString(),
    );
    const none = approval('a-none', 'subagent', '无有效期审批', null);
    let list = [expired, soon, normal, none];
    api.apiGet.mockImplementation(async () => ({ approvals: list }));
    renderWithProviders(<ApprovalsPage />);
    await waitFor(() =>
      expect(screen.getByTestId('approvals-count')).toHaveTextContent('4 项待审批'),
    );

    const expiredChip = screen.getByTestId('approvals-expired-count');
    const soonChip = screen.getByTestId('approvals-expiring-count');
    expect(expiredChip).toHaveTextContent('1 项已过期');
    expect(expiredChip).toHaveAttribute('aria-pressed', 'false');
    expect(soonChip).toHaveTextContent('1 项即将到期');
    expect(soonChip).toHaveAttribute('aria-pressed', 'false');

    // 只看已过期：列表缩小、页头总数与徽标计数不变
    fireEvent.click(expiredChip);
    expect(expiredChip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('approval-a-expired')).toBeInTheDocument();
    expect(screen.queryByTestId('approval-a-soon')).not.toBeInTheDocument();
    expect(screen.queryByTestId('approval-a-normal')).not.toBeInTheDocument();
    expect(screen.queryByTestId('approval-a-none')).not.toBeInTheDocument();
    expect(screen.getByTestId('approval-result-count')).toHaveTextContent('显示 1 / 4 项');
    expect(screen.getByTestId('approvals-count')).toHaveTextContent('4 项待审批');

    // 切换到即将到期，再与来源组合（flow 命中；tool 无匹配）
    fireEvent.click(soonChip);
    expect(expiredChip).toHaveAttribute('aria-pressed', 'false');
    expect(soonChip).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('approval-a-soon')).toBeInTheDocument();
    expect(screen.queryByTestId('approval-a-expired')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('approval-filter-flow'));
    expect(screen.getByTestId('approval-a-soon')).toBeInTheDocument();
    expect(screen.getByTestId('approval-result-count')).toHaveTextContent('显示 1 / 4 项');
    fireEvent.click(screen.getByTestId('approval-filter-tool'));
    expect(screen.getByTestId('approval-filtered-empty')).toBeInTheDocument();
    expect(screen.getByTestId('approval-result-count')).toHaveTextContent('显示 0 / 4 项');

    // 清除搜索与筛选：恢复全部与全部来源，到期筛选徽标恢复未按下
    fireEvent.click(screen.getByTestId('approval-clear-filters'));
    await waitFor(() => expect(screen.getByTestId('approval-a-expired')).toBeInTheDocument());
    expect(screen.getByTestId('approval-a-soon')).toBeInTheDocument();
    expect(screen.getByTestId('approval-a-normal')).toBeInTheDocument();
    expect(screen.getByTestId('approval-a-none')).toBeInTheDocument();
    expect(screen.getByTestId('approval-filter-all')).toHaveAttribute('aria-pressed', 'true');
    expect(screen.getByTestId('approvals-expiring-count')).toHaveAttribute('aria-pressed', 'false');

    // 搜索 + 到期筛选组合无匹配
    fireEvent.click(screen.getByTestId('approvals-expiring-count'));
    fireEvent.change(screen.getByTestId('approval-search'), { target: { value: '不存在' } });
    expect(screen.getByTestId('approval-filtered-empty')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('approval-search-clear'));
    expect(screen.getByTestId('approval-a-soon')).toBeInTheDocument();

    // 当前到期筛选对应审批消失后自动回到全部（刷新后已过期项被解决）
    fireEvent.click(screen.getByTestId('approvals-expired-count'));
    expect(screen.getByTestId('approval-result-count')).toHaveTextContent('显示 1 / 4 项');
    list = list.slice(1);
    fireEvent.click(screen.getByRole('button', { name: '刷新' }));
    await waitFor(() =>
      expect(screen.getByTestId('approvals-count')).toHaveTextContent('3 项待审批'),
    );
    expect(screen.queryByTestId('approvals-expired-count')).not.toBeInTheDocument();
    expect(screen.getByTestId('approval-a-soon')).toBeInTheDocument();
    expect(screen.getByTestId('approval-a-normal')).toBeInTheDocument();
    expect(screen.getByTestId('approval-a-none')).toBeInTheDocument();
    expect(screen.getByTestId('approvals-expiring-count')).toHaveAttribute('aria-pressed', 'false');
  });
});
