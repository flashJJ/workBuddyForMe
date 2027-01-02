// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import type { WorkApproval, WorkSignal, WorkSignalSnapshot } from '@wbfm/shared';
import { renderWithProviders } from '@/test/render';
import { AppSidebar } from '../app-sidebar';

const stream = vi.hoisted(() => ({ snapshot: null as WorkSignalSnapshot | null }));
const apiGetMock = vi.hoisted(() => vi.fn());
const usePathname = vi.fn(() => '/chat');

vi.mock('@/lib/hooks/use-work-signals', () => ({
  useWorkSignals: () => ({ snapshot: stream.snapshot, connected: Boolean(stream.snapshot) }),
}));

vi.mock('@/lib/api/client', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/lib/api/client')>();
  return { ...actual, apiGet: apiGetMock };
});

vi.mock('next/link', () => ({
  default: ({ href, children, ...props }: { href: string; children: React.ReactNode }) => (
    <a href={href} {...props}>
      {children}
    </a>
  ),
}));

vi.mock('next/navigation', () => ({
  usePathname: () => usePathname(),
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

function signal(
  id: string,
  outcome: WorkSignal['outcome'],
  overrides: Partial<WorkSignal> = {},
): WorkSignal {
  return {
    key: `task:${id}`,
    source: 'task',
    runId: id,
    title: `任务 ${id}`,
    outcome,
    attention: 'none',
    activity: 'thinking',
    stepLabel: null,
    completedSteps: 0,
    totalSteps: null,
    startedAt: '2027-01-02T00:00:00.000Z',
    updatedAt: '2027-01-02T00:00:00.000Z',
    endedAt: null,
    errorReason: null,
    deepLink: `/tasks?run=${id}`,
    ...overrides,
  };
}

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

function setSnapshot(signals: WorkSignal[], approvals: WorkApproval[]): void {
  stream.snapshot = {
    seq: 1,
    generatedAt: '2027-01-02T00:00:00.000Z',
    signals,
    approvals,
  };
}

describe('侧栏工作台运行态提示（共享工作信号）', () => {
  beforeEach(() => {
    window.localStorage.clear();
    usePathname.mockReturnValue('/chat');
    stream.snapshot = null;
    apiGetMock.mockImplementation(async (url: string) => {
      if (url === '/api/approvals') return { approvals: stream.snapshot?.approvals ?? [] };
      return {};
    });
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('运行中/排队信号计数显示、无障碍描述与 tooltip；终态不计入；无待审批时无红色徽标', async () => {
    setSnapshot(
      [signal('a', 'running'), signal('b', 'queued'), signal('c', 'succeeded'), signal('d', 'failed')],
      [],
    );
    renderWithProviders(<AppSidebar />);
    const toggle = await screen.findByTestId('sidebar-workbench-toggle');
    await waitFor(() =>
      expect(screen.getByTestId('sidebar-workbench-running')).toHaveTextContent('2'),
    );
    expect(screen.getByTestId('sidebar-workbench-running')).toHaveAttribute('aria-hidden', 'true');
    expect(screen.getByTestId('sidebar-workbench-running-desc')).toHaveTextContent(
      '工作台有 2 项运行中',
    );
    expect(toggle).toHaveAttribute(
      'aria-describedby',
      'sidebar-workbench-running-desc sidebar-workbench-failure-desc',
    );
    expect(toggle).toHaveAttribute('title', '工作台 · 2 项运行中 · 1 项失败');
    expect(screen.getByTestId('sidebar-workbench-failure-desc')).toHaveTextContent(
      '工作台最近有 1 项失败',
    );
    expect(screen.queryByTestId('sidebar-workbench-attention-desc')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-workbench-badge')).not.toBeInTheDocument();
  });

  it('运行中与待审批并存：折叠态两枚徽标与两段描述，展开后审批入口徽标保留且描述仅指向运行态', async () => {
    setSnapshot([signal('a', 'running')], [approval('p1')]);
    renderWithProviders(<AppSidebar />);
    const toggle = await screen.findByTestId('sidebar-workbench-toggle');
    await waitFor(() =>
      expect(screen.getByTestId('sidebar-workbench-badge')).toHaveTextContent('1'),
    );
    expect(screen.getByTestId('sidebar-workbench-running')).toHaveTextContent('1');
    await waitFor(() =>
      expect(toggle).toHaveAttribute(
        'aria-describedby',
        'sidebar-pending-approvals-desc sidebar-workbench-running-desc',
      ),
    );
    expect(toggle).toHaveAttribute('title', '工作台 · 1 项运行中');

    fireEvent.click(toggle);
    await waitFor(() =>
      expect(screen.queryByTestId('sidebar-workbench-badge')).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('sidebar-approvals-badge')).toHaveTextContent('1');
    expect(toggle).toHaveAttribute('aria-describedby', 'sidebar-workbench-running-desc');
    expect(screen.getByTestId('sidebar-workbench-running')).toHaveTextContent('1');
  });

  it('仅有成功/取消终态信号时不显示运行态计数与描述', async () => {
    setSnapshot([signal('s', 'succeeded'), signal('c', 'cancelled')], []);
    renderWithProviders(<AppSidebar />);
    const toggle = await screen.findByTestId('sidebar-workbench-toggle');
    await waitFor(() => expect(apiGetMock).toHaveBeenCalledWith('/api/approvals'));
    expect(screen.queryByTestId('sidebar-workbench-running')).not.toBeInTheDocument();
    expect(screen.queryByTestId('sidebar-workbench-running-desc')).not.toBeInTheDocument();
    expect(toggle).not.toHaveAttribute('aria-describedby');
    expect(toggle).toHaveAttribute('title', '工作台');
  });

});
