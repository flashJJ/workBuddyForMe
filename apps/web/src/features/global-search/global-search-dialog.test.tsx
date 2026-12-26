// @vitest-environment jsdom
import * as React from 'react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import { I18nProvider } from '@/lib/i18n/i18n-context';
import type { ProjectSummary } from '@wbfm/shared/types';
import { GlobalSearchDialog } from './global-search-dialog';

const { chatHit, taskHit, knowledgeHit, groups, setQuery, copyText, searchArgs } = vi.hoisted(() => {
  const setQuery = () => undefined;
  const copyText = vi.fn();
  const searchArgs: { projectId: string | null } = { projectId: null };
  const chatHit = {
    domain: 'chat' as const,
    id: 'm1',
    title: '接口版本 v2.3',
    snippet: '超时 8000 毫秒',
    timestamp: '2026-11-22T00:00:00.000Z',
    deepLink: '/chat?conversation=c1&message=m1',
    action: 'open' as const,
  };
  const taskHit = {
    domain: 'task' as const,
    id: 'run-1',
    title: '整理三份文档',
    snippet: '运行开始',
    timestamp: '2026-11-22T00:01:00.000Z',
    deepLink: '/timeline?scope=task&id=run-1',
    action: 'open' as const,
  };
  const knowledgeHit = {
    domain: 'knowledge' as const,
    id: 'd1',
    title: '青鸟计划.md',
    snippet: '.md · indexed',
    timestamp: '2026-11-22T00:02:00.000Z',
    deepLink: '/knowledge?kb=kb1',
    action: 'open' as const,
  };
  return {
    chatHit,
    taskHit,
    knowledgeHit,
    setQuery,
    copyText,
    searchArgs,
    groups: [
      { domain: 'chat' as const, hits: [chatHit] },
      { domain: 'task' as const, hits: [taskHit] },
      { domain: 'knowledge' as const, hits: [knowledgeHit] },
    ],
  };
});

vi.mock('@/lib/utils/clipboard', () => ({ copyText }));

vi.mock('./use-global-search', () => ({
  useGlobalSearch: (_open: boolean, _domain: string, projectId: string | null) => {
    searchArgs.projectId = projectId;
    return {
      query: '青鸟',
      setQuery,
      groups: projectId
        ? [{ domain: 'chat' as const, hits: [{ ...chatHit, projectId: 'p1', projectName: '论文' }] }]
        : groups,
      failedDomains: projectId ? [] : ['meeting'],
      loading: false,
    };
  },
}));

const PROJECTS: ProjectSummary[] = [
  {
    id: 'p1',
    name: '论文',
    emoji: '📚',
    color: null,
    description: '',
    instructions: '',
    defaultAssistantId: null,
    knowledgeBaseIds: [],
    workingDirectory: null,
    pinned: false,
    archivedAt: null,
    conversationCount: 0,
    lastMessageAt: null,
    createdAt: '2025-01-01T00:00:00.000Z',
    updatedAt: '2025-01-01T00:00:00.000Z',
  },
];

describe('v4.18 全局检索弹层', () => {
  beforeEach(() => {
    copyText.mockReset();
    copyText.mockResolvedValue(undefined);
  });

  it('分组展示、失败域提示，键盘上下选择后回车打开', async () => {
    const onOpenHit = vi.fn();
    render(
      <I18nProvider skipHydration>
        <GlobalSearchDialog open onOpenChange={vi.fn()} onOpenHit={onOpenHit} />
      </I18nProvider>,
    );

    expect(screen.getByTestId('global-search-group-chat')).toBeInTheDocument();
    expect(screen.getByTestId('global-search-group-task')).toBeInTheDocument();
    expect(screen.getByTestId('global-search-failed')).toHaveTextContent('会议');

    const dialog = screen.getByTestId('global-search-dialog');
    fireEvent.keyDown(dialog, { key: 'ArrowDown' });
    await new Promise((resolve) => setTimeout(resolve, 0));
    fireEvent.keyDown(dialog, { key: 'Enter' });
    expect(onOpenHit).toHaveBeenCalledWith(taskHit);
  });

  it('知识结果复制引用：只复制标题与深链，弹层保持打开', async () => {
    const onOpenChange = vi.fn();
    render(
      <I18nProvider skipHydration>
        <GlobalSearchDialog open onOpenChange={onOpenChange} onOpenHit={vi.fn()} />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId('global-search-copy-knowledge'));

    await waitFor(() =>
      expect(copyText).toHaveBeenCalledWith('青鸟计划.md — /knowledge?kb=kb1'),
    );
    expect(await screen.findByTestId('global-search-copy-status')).toHaveTextContent('已复制引用');
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByTestId('global-search-dialog')).toBeInTheDocument();
  });

  it('知识结果「新建任务」跳转 /tasks?draft= 并关闭弹层', async () => {
    const onOpenChange = vi.fn();
    render(
      <I18nProvider skipHydration>
        <GlobalSearchDialog open onOpenChange={onOpenChange} onOpenHit={vi.fn()} />
      </I18nProvider>,
    );

    const link = screen.getByTestId('global-search-new-task');
    const href = link.getAttribute('href') ?? '';
    expect(href.startsWith('/tasks?draft=')).toBe(true);
    expect(new URL(href, 'http://localhost').searchParams.get('draft')).toBe(
      '请基于文档《青鸟计划.md》继续处理：/knowledge?kb=kb1',
    );
    // 阻止 jsdom 真实导航，只验证点击后的关闭回调
    const preventNavigation = (event: MouseEvent) => event.preventDefault();
    document.addEventListener('click', preventNavigation, true);
    fireEvent.click(link);
    document.removeEventListener('click', preventNavigation, true);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('复制失败只做内联提示，不阻断弹层', async () => {
    copyText.mockRejectedValueOnce(new Error('denied'));
    render(
      <I18nProvider skipHydration>
        <GlobalSearchDialog open onOpenChange={vi.fn()} onOpenHit={vi.fn()} />
      </I18nProvider>,
    );

    fireEvent.click(screen.getByTestId('global-search-copy-knowledge'));

    expect(await screen.findByTestId('global-search-copy-status')).toHaveTextContent('复制失败');
    expect(screen.getByTestId('global-search-dialog')).toBeInTheDocument();
  });

  it('v7.41：项目筛选联动 projectId，对话结果按项目分组展示', async () => {
    searchArgs.projectId = null;
    render(
      <I18nProvider skipHydration>
        <GlobalSearchDialog open onOpenChange={vi.fn()} onOpenHit={vi.fn()} projects={PROJECTS} />
      </I18nProvider>,
    );

    fireEvent.keyDown(screen.getByTestId('global-search-project-filter'), { key: 'ArrowDown' });
    fireEvent.click(screen.getByRole('option', { name: /论文/ }));
    await waitFor(() => expect(searchArgs.projectId).toBe('p1'));
    expect(screen.getByTestId('global-search-project-group-p1')).toBeInTheDocument();
    expect(screen.getByTestId('global-search-project-label-p1')).toHaveTextContent('论文');
  });
});
