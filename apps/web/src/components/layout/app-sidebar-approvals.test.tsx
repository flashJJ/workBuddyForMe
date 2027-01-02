// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { WorkApproval } from '@wbfm/shared';
import { renderWithProviders } from '@/test/render';
import { AppSidebar } from './app-sidebar';

const apiGetMock = vi.hoisted(() => vi.fn());
const usePathname = vi.fn(() => '/chat');

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet: apiGetMock };
});

// 待审批提醒的 SSE 由独立 hook 测试覆盖；侧栏测试只验证 API 查询驱动的徽标/无障碍输出
vi.mock('@/lib/hooks/use-work-signals', () => ({
  useWorkSignals: () => ({ snapshot: null, connected: false }),
}));

vi.mock('next/link', () => ({
  default: ({
    href,
    children,
    ...props
  }: {
    href: string;
    children: React.ReactNode;
  }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => usePathname(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

function approval(id: string): WorkApproval {
  return {
    id,
    source: 'tool',
    title: `待审批 ${id}`,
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

function mockApprovals(approvals: WorkApproval[]): void {
  apiGetMock.mockImplementation(async (url: string) => {
    if (url === '/api/approvals') return { approvals };
    return {};
  });
}

describe('侧栏待审批提醒（待审批不再埋在折叠工作台里）', () => {
  beforeEach(() => {
    apiGetMock.mockReset();
    usePathname.mockReturnValue('/chat');
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('有待审批：折叠态显示工作台徽标，展开后审批入口显示徽标与无障碍数量', async () => {
    mockApprovals([approval('a'), approval('b')]);
    renderWithProviders(<AppSidebar />);
    const toggle = await screen.findByTestId('sidebar-workbench-toggle');
    await waitFor(() => expect(screen.getByTestId('sidebar-workbench-badge')).toHaveTextContent('2'));
    expect(screen.getByTestId('sidebar-workbench-badge')).toHaveAttribute('aria-hidden', 'true');
    expect(toggle).toHaveAccessibleName('展开工作台入口');
    expect(toggle).toHaveAccessibleDescription('审批中心有 2 项待审批');

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(screen.queryByTestId('sidebar-workbench-badge')).not.toBeInTheDocument(),
    );
    const link = screen.getByRole('link', { name: '审批中心' });
    expect(link).toHaveAttribute('href', '/approvals');
    expect(link).toHaveAttribute('title', '审批中心 · 2 项待审批');
    expect(link).toHaveAccessibleDescription('审批中心有 2 项待审批');
    expect(screen.getByTestId('sidebar-approvals-badge')).toHaveTextContent('2');
  });

  it('无待审批：不显示任何徽标，工作台按钮与审批链接保持原名', async () => {
    mockApprovals([]);
    renderWithProviders(<AppSidebar />);
    const toggle = await screen.findByTestId('sidebar-workbench-toggle');
    await waitFor(() => expect(apiGetMock).toHaveBeenCalledWith('/api/approvals'));
    await waitFor(() =>
      expect(screen.queryByTestId('sidebar-workbench-badge')).not.toBeInTheDocument(),
    );
    expect(toggle).toHaveAccessibleName('展开工作台入口');
    expect(toggle).not.toHaveAttribute('aria-describedby');
    fireEvent.click(toggle);
    expect(screen.queryByTestId('sidebar-approvals-badge')).not.toBeInTheDocument();
    expect(screen.getByRole('link', { name: '审批中心' })).toHaveAttribute('href', '/approvals');
  });
});
