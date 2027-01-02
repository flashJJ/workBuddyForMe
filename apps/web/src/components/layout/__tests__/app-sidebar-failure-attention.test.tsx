// @vitest-environment jsdom
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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

function setSnapshot(signals: WorkSignal[], approvals: WorkApproval[]): void {
  stream.snapshot = { seq: 1, generatedAt: '2027-01-02T00:00:00.000Z', signals, approvals };
}

describe('侧栏工作台失败/需输入提醒与运行中列表（共享工作信号）', () => {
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
  it('需输入与失败提醒：警示色运行数、描述拼接、最近失败列表（最多 2 条/倒序/原因/深链/更多）', async () => {
    setSnapshot(
      [
        signal('run', 'running', {
          title: '持续运行任务',
          updatedAt: '2027-01-02T03:00:00.000Z',
        }),
        signal('flow', 'waiting', {
          key: 'flow:f1',
          source: 'flow',
          runId: 'f1',
          title: '等待人工审批',
          attention: 'input',
          updatedAt: '2027-01-02T01:00:00.000Z',
          deepLink: '/flows/wf1?run=f1',
        }),
        signal('fail-new', 'failed', {
          key: 'task:fail-new',
          runId: 'fail-new',
          title: '失败任务',
          errorReason: '模型超时',
          endedAt: '2027-01-02T04:00:00.000Z',
          updatedAt: '2027-01-02T04:00:00.000Z',
        }),
        signal('fail-mid', 'interrupted', {
          key: 'task:fail-mid',
          runId: 'fail-mid',
          title: '中断任务',
          errorReason: '手动中断',
          endedAt: '2027-01-02T03:00:00.000Z',
          updatedAt: '2027-01-02T03:00:00.000Z',
        }),
        signal('fail-old', 'budget_exceeded', {
          key: 'task:fail-old',
          runId: 'fail-old',
          title: '预算超限任务',
          errorReason: '预算耗尽',
          endedAt: '2027-01-02T02:00:00.000Z',
          updatedAt: '2027-01-02T02:00:00.000Z',
        }),
      ],
      [],
    );
    renderWithProviders(<AppSidebar />);
    const toggle = await screen.findByTestId('sidebar-workbench-toggle');
    await waitFor(() =>
      expect(screen.getByTestId('sidebar-workbench-running')).toHaveTextContent('2'),
    );
    expect(screen.getByTestId('sidebar-workbench-running')).toHaveAttribute(
      'data-attention',
      'input',
    );
    expect(screen.getByTestId('sidebar-workbench-attention-desc')).toHaveTextContent(
      '工作台有 1 项需输入',
    );
    expect(screen.getByTestId('sidebar-workbench-failure-desc')).toHaveTextContent(
      '工作台最近有 3 项失败',
    );
    await waitFor(() =>
      expect(toggle).toHaveAttribute(
        'aria-describedby',
        'sidebar-workbench-running-desc sidebar-workbench-attention-desc sidebar-workbench-failure-desc',
      ),
    );
    expect(toggle).toHaveAttribute(
      'title',
      '工作台 · 2 项运行中 · 1 项需输入 · 3 项失败',
    );

    fireEvent.click(toggle);
    const failedList = await screen.findByTestId('sidebar-failed-list');
    const links = within(failedList).getAllByRole('link');
    expect(links).toHaveLength(2);
    expect(links[0]).toHaveTextContent('失败任务');
    expect(links[0]).toHaveTextContent('任务');
    expect(links[0]).toHaveTextContent('模型超时');
    expect(links[0]).toHaveAttribute('href', '/tasks?run=fail-new');
    expect(links[1]).toHaveTextContent('中断任务');
    expect(links[1]).toHaveTextContent('手动中断');
    const failedToggle = screen.getByTestId('sidebar-failed-toggle');
    expect(failedToggle).toHaveTextContent('另有 1 项 · 展开全部');
    expect(failedToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('sidebar-failed-item-task-fail-old')).not.toBeInTheDocument();
    expect(screen.getByTestId('sidebar-failed-item-task-fail-new')).toBeInTheDocument();
    fireEvent.click(failedToggle);
    expect(within(failedList).getAllByRole('link')).toHaveLength(3);
    expect(screen.getByTestId('sidebar-failed-item-task-fail-old')).toBeInTheDocument();
    expect(failedToggle).toHaveTextContent('收起');
    expect(failedToggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(failedToggle);
    expect(within(failedList).getAllByRole('link')).toHaveLength(2);
    expect(screen.queryByTestId('sidebar-failed-item-task-fail-old')).not.toBeInTheDocument();
    const runningList = screen.getByTestId('sidebar-running-list');
    const runningLinks = within(runningList).getAllByRole('link');
    expect(runningLinks[0]).toHaveTextContent('流程');
    expect(runningLinks[1]).toHaveTextContent('任务');
    expect(runningLinks[0]).toHaveTextContent('等待人工审批');
    expect(runningLinks[1]).toHaveTextContent('持续运行任务');
  });

  it('展开工作台显示运行中列表：最多 3 条，需输入优先，含步骤、进度、深链与更多计数', async () => {
    setSnapshot(
      [
        signal('old', 'running', {
          title: '旧任务',
          updatedAt: '2027-01-02T01:00:00.000Z',
        }),
        signal('flow', 'waiting', {
          key: 'flow:f1',
          source: 'flow',
          runId: 'f1',
          title: '等待人工审批',
          attention: 'input',
          stepLabel: '人工审核 等待人工审核',
          completedSteps: 1,
          totalSteps: 3,
          updatedAt: '2027-01-02T00:00:00.000Z',
          deepLink: '/flows/wf1?run=f1',
        }),
        signal('new', 'running', {
          title: '最新任务',
          stepLabel: '读取文档',
          completedSteps: 1,
          totalSteps: 3,
          updatedAt: '2027-01-02T03:00:00.000Z',
        }),
        signal('queued', 'queued', {
          title: '排队任务',
          updatedAt: '2027-01-02T02:00:00.000Z',
        }),
      ],
      [],
    );
    renderWithProviders(<AppSidebar />);
    const toggle = await screen.findByTestId('sidebar-workbench-toggle');
    await waitFor(() =>
      expect(screen.getByTestId('sidebar-workbench-running')).toHaveTextContent('4'),
    );
    fireEvent.click(toggle);

    const list = await screen.findByTestId('sidebar-running-list');
    const links = within(list).getAllByRole('link');
    expect(links).toHaveLength(3);
    expect(links[0]).toHaveTextContent('等待人工审批');
    expect(links[0]).toHaveTextContent('流程');
    expect(links[0]).toHaveTextContent('需输入');
    expect(links[0]).toHaveTextContent('1/3');
    expect(links[0]).toHaveTextContent('人工审核 等待人工审核');
    expect(links[0]).toHaveAttribute('href', '/flows/wf1?run=f1');
    expect(links[0]).toHaveAttribute('title', '等待人工审批 · 人工审核 等待人工审核');
    expect(links[1]).toHaveTextContent('最新任务');
    expect(links[1]).toHaveTextContent('任务');
    expect(links[1]).toHaveTextContent('读取文档');
    expect(links[1]).toHaveTextContent('1/3');
    expect(links[1]).toHaveAttribute('href', '/tasks?run=new');
    expect(links[2]).toHaveTextContent('排队任务');
    const runningToggle = screen.getByTestId('sidebar-running-toggle');
    expect(runningToggle).toHaveTextContent('另有 1 项 · 展开全部');
    expect(runningToggle).toHaveAttribute('aria-expanded', 'false');
    expect(screen.queryByTestId('sidebar-running-item-task-old')).not.toBeInTheDocument();
    expect(screen.getByTestId('sidebar-running-item-flow-f1')).toBeInTheDocument();
    fireEvent.click(runningToggle);
    expect(within(list).getAllByRole('link')).toHaveLength(4);
    expect(screen.getByTestId('sidebar-running-item-task-old')).toBeInTheDocument();
    expect(runningToggle).toHaveTextContent('收起');
    expect(runningToggle).toHaveAttribute('aria-expanded', 'true');
    fireEvent.click(runningToggle);
    expect(within(list).getAllByRole('link')).toHaveLength(3);
    expect(screen.queryByTestId('sidebar-running-item-task-old')).not.toBeInTheDocument();
  });
});
