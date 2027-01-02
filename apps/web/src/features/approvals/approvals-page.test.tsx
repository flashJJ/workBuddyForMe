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

function approval(id: string, source: WorkApproval['source'], title: string): WorkApproval {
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
});
