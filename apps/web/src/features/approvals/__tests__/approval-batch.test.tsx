// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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

function approval(id: string, title: string): WorkApproval {
  return {
    id,
    source: 'tool',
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

describe('审批多选与批量处理（2027-01-02）', () => {
  beforeEach(() => {
    api.apiGet.mockReset();
    api.apiPost.mockReset();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('全选/单选/批量允许：确认后逐项调用并刷新，成功后清空选择与提示', async () => {
    const a = approval('a', '审批 A');
    const b = approval('b', '审批 B');
    const c = approval('c', '审批 C');
    let list = [a, b, c];
    api.apiGet.mockImplementation(async () => ({ approvals: list }));
    api.apiPost.mockImplementation(async (url: string) => {
      list = list.filter((item) => item.id !== url.split('/')[3]);
      return { ok: true };
    });
    renderWithProviders(<ApprovalsPage />);
    await waitFor(() =>
      expect(screen.getByTestId('approvals-count')).toHaveTextContent('3 项待审批'),
    );

    const selectAll = screen.getByTestId('approval-select-all');
    fireEvent.click(selectAll);
    expect(screen.getByTestId('approval-select-a')).toBeChecked();
    expect(screen.getByTestId('approval-select-b')).toBeChecked();
    expect(screen.getByTestId('approval-select-c')).toBeChecked();
    expect(screen.getByTestId('approval-selected-count')).toHaveTextContent('已选 3 项');
    fireEvent.click(selectAll);
    expect(screen.getByTestId('approval-selected-count')).toHaveTextContent('已选 0 项');
    expect(screen.getByTestId('approval-batch-allow')).toBeDisabled();

    fireEvent.click(screen.getByTestId('approval-select-a'));
    fireEvent.click(screen.getByTestId('approval-select-b'));
    expect(screen.getByTestId('approval-selected-count')).toHaveTextContent('已选 2 项');
    fireEvent.click(screen.getByTestId('approval-batch-allow'));

    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('批量允许 2 项审批？')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '批量允许' }));
    await waitFor(() => expect(api.apiPost).toHaveBeenCalledTimes(2));
    expect(api.apiPost).toHaveBeenNthCalledWith(1, '/api/approvals/a/resolve', {
      action: 'allow',
    });
    expect(api.apiPost).toHaveBeenNthCalledWith(2, '/api/approvals/b/resolve', {
      action: 'allow',
    });
    expect(await screen.findByTestId('approvals-notice')).toHaveTextContent('已处理 2 项审批');
    await waitFor(() =>
      expect(screen.getByTestId('approval-selected-count')).toHaveTextContent('已选 0 项'),
    );
    await waitFor(() =>
      expect(screen.getByTestId('approvals-count')).toHaveTextContent('1 项待审批'),
    );
    expect(screen.queryByTestId('approval-a')).not.toBeInTheDocument();
    expect(screen.queryByTestId('approval-b')).not.toBeInTheDocument();
    expect(screen.getByTestId('approval-c')).toBeInTheDocument();
  });

  it('批量拒绝部分失败：成功项移除、失败项保留选中并显示部分失败提示', async () => {
    const a = approval('a', '审批 A');
    const b = approval('b', '审批 B');
    const c = approval('c', '审批 C');
    let list = [a, b, c];
    api.apiGet.mockImplementation(async () => ({ approvals: list }));
    api.apiPost.mockImplementation(async (url: string) => {
      if (url === '/api/approvals/b/resolve') throw new Error('resolve failed');
      list = list.filter((item) => item.id !== url.split('/')[3]);
      return { ok: true };
    });
    renderWithProviders(<ApprovalsPage />);
    await waitFor(() =>
      expect(screen.getByTestId('approvals-count')).toHaveTextContent('3 项待审批'),
    );

    fireEvent.click(screen.getByTestId('approval-select-a'));
    fireEvent.click(screen.getByTestId('approval-select-b'));
    fireEvent.click(screen.getByTestId('approval-batch-deny'));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText('批量拒绝 2 项审批？')).toBeInTheDocument();
    fireEvent.click(within(dialog).getByRole('button', { name: '批量拒绝' }));

    expect(
      await screen.findByText('1 / 2 项处理失败，已保留选中项'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('approvals-notice')).toHaveTextContent('已处理 1 项审批');
    await waitFor(() =>
      expect(screen.getByTestId('approval-selected-count')).toHaveTextContent('已选 1 项'),
    );
    expect(screen.getByTestId('approval-select-b')).toBeChecked();
    expect(screen.queryByTestId('approval-select-a')).not.toBeInTheDocument();
    expect(screen.getByTestId('approval-c')).toBeInTheDocument();
  });

  it('取消确认不执行批量操作；清除选择后按钮禁用', async () => {
    const a = approval('a', '审批 A');
    const b = approval('b', '审批 B');
    api.apiGet.mockResolvedValue({ approvals: [a, b] });
    api.apiPost.mockResolvedValue({ ok: true });
    renderWithProviders(<ApprovalsPage />);
    await waitFor(() =>
      expect(screen.getByTestId('approvals-count')).toHaveTextContent('2 项待审批'),
    );

    fireEvent.click(screen.getByTestId('approval-select-a'));
    expect(screen.getByTestId('approval-selected-count')).toHaveTextContent('已选 1 项');
    fireEvent.click(screen.getByTestId('approval-batch-deny'));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: '取消' }));
    await waitFor(() => expect(screen.queryByRole('dialog')).not.toBeInTheDocument());
    expect(api.apiPost).not.toHaveBeenCalled();
    expect(screen.getByTestId('approval-select-a')).toBeChecked();

    fireEvent.click(screen.getByTestId('approval-clear-selection'));
    expect(screen.getByTestId('approval-selected-count')).toHaveTextContent('已选 0 项');
    expect(screen.getByTestId('approval-select-a')).not.toBeChecked();
    expect(screen.getByTestId('approval-batch-allow')).toBeDisabled();
    expect(screen.getByTestId('approval-batch-deny')).toBeDisabled();
  });
});
