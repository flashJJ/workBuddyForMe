// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { ConversationSidebar } from '../conversation-sidebar';
import { installMatchMedia, makeConv, makeProject } from './sidebar-fixtures';

beforeEach(() => {
  window.localStorage.clear();
  installMatchMedia();
});

const baseProps = {
  activeId: null,
  onSelect: vi.fn(),
  onNew: vi.fn(),
  onRename: vi.fn(),
  onDelete: vi.fn(),
} as const;

describe('ConversationSidebar · 会话行与列内搜索', () => {
  it('会话行展示置顶/归档标记，菜单触发移动、置顶、归档、改名与删除', () => {
    const c1 = makeConv('c1', {
      title: '项目会话',
      projectId: 'p1',
      pinned: true,
      archivedAt: '2025-01-02T00:00:00.000Z',
    });
    const onMove = vi.fn();
    const onTogglePin = vi.fn();
    const onToggleArchive = vi.fn();
    const onRename = vi.fn();
    const onDelete = vi.fn();
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[c1]}
        projects={[makeProject('p1', { name: '论文' })]}
        activeId="c1"
        onRename={onRename}
        onDelete={onDelete}
        onMove={onMove}
        onTogglePin={onTogglePin}
        onToggleArchive={onToggleArchive}
      />,
    );

    const row = screen.getByTestId('conversation-row-c1');
    expect(within(row).getByLabelText('置顶')).toBeInTheDocument();
    expect(within(row).getByText('已归档')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('conversation-row-more-c1'));
    fireEvent.click(screen.getByTestId('conversation-row-move-c1'));
    expect(onMove).toHaveBeenCalledWith(c1);

    fireEvent.click(screen.getByTestId('conversation-row-more-c1'));
    fireEvent.click(screen.getByTestId('conversation-row-pin-c1'));
    expect(onTogglePin).toHaveBeenCalledWith(c1);

    fireEvent.click(screen.getByTestId('conversation-row-more-c1'));
    fireEvent.click(screen.getByTestId('conversation-row-archive-c1'));
    expect(onToggleArchive).toHaveBeenCalledWith(c1);

    fireEvent.click(screen.getByTestId('conversation-row-more-c1'));
    fireEvent.click(screen.getByTestId('conversation-row-rename-c1'));
    expect(onRename).toHaveBeenCalledWith(c1);

    fireEvent.click(screen.getByTestId('conversation-row-more-c1'));
    fireEvent.click(screen.getByTestId('conversation-row-delete-c1'));
    expect(onDelete).toHaveBeenCalledWith(c1);
  });

  it('v7.43：仅未归档、未分组工作会话显示 AI 建议归类入口', () => {
    const onSuggestProject = vi.fn();
    const eligible = makeConv('c1', { title: '散会话', kind: 'work' });
    const grouped = makeConv('c2', { title: '已归属', kind: 'work', projectId: 'p1' });
    const archived = makeConv('c3', { title: '归档会话', kind: 'work', archivedAt: '2025-01-02T00:00:00.000Z' });
    const pet = makeConv('c4', { title: '私聊', kind: 'pet' });
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[eligible, grouped, archived, pet]}
        projects={[makeProject('p1', { name: '论文' })]}
        includeArchived
        onToggleArchived={vi.fn()}
        onSuggestProject={onSuggestProject}
      />,
    );

    fireEvent.click(screen.getByTestId('conversation-row-more-c1'));
    fireEvent.click(screen.getByTestId('conversation-row-suggest-project-c1'));
    expect(onSuggestProject).toHaveBeenCalledWith(eligible);

    for (const id of ['c2', 'c3', 'c4']) {
      fireEvent.click(screen.getByTestId(`conversation-row-more-${id}`));
      expect(screen.queryByTestId(`conversation-row-suggest-project-${id}`)).toBeNull();
      fireEvent.click(screen.getByTestId(`conversation-row-more-${id}`));
    }
  });

  it('列内搜索：输入触发查询、清除关闭并清空，结果标注所属项目', () => {
    const onSearchChange = vi.fn();
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[]}
        projects={[makeProject('p1', { name: '论文' })]}
        searchText="会话"
        searchResults={[makeConv('c1', { title: '匹配会话', projectId: 'p1' })]}
        onSearchChange={onSearchChange}
      />,
    );

    expect(screen.getByTestId('conversation-search-results')).toBeInTheDocument();
    expect(screen.getByTestId('conversation-row-project-c1')).toHaveTextContent('论文');

    fireEvent.click(screen.getByTestId('conversation-search'));
    const input = screen.getByTestId('conversation-search-input');
    fireEvent.change(input, { target: { value: '会话A' } });
    expect(onSearchChange).toHaveBeenCalledWith('会话A');
    fireEvent.click(screen.getByTestId('conversation-search-clear'));
    expect(onSearchChange).toHaveBeenCalledWith('');
    expect(screen.queryByTestId('conversation-search-input')).toBeNull();
  });

  it('搜索无结果显示空态', () => {
    renderWithProviders(
      <ConversationSidebar {...baseProps} conversations={[]} searchText="不存在" searchResults={[]} />,
    );
    expect(screen.getByText('没有匹配的会话')).toBeInTheDocument();
  });

  it('显示已归档开关、加载更多与新建项目入口', () => {
    const onToggleArchived = vi.fn();
    const onLoadMore = vi.fn();
    const onCreateProject = vi.fn();
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[makeConv('c1', { title: '会话一' })]}
        includeArchived={false}
        onToggleArchived={onToggleArchived}
        hasMore
        onLoadMore={onLoadMore}
        onCreateProject={onCreateProject}
      />,
    );

    fireEvent.click(screen.getByTestId('conversation-show-archived'));
    expect(onToggleArchived).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('conversation-load-more'));
    expect(onLoadMore).toHaveBeenCalledTimes(1);
    fireEvent.click(screen.getByTestId('project-create'));
    expect(onCreateProject).toHaveBeenCalledTimes(1);
  });
});

describe('ConversationSidebar · v7.41 状态点 / 视图 / 拖拽', () => {
  it('会话行显示运行中 / 待审批状态点', () => {
    const c1 = makeConv('c1', { title: '运行中会话', projectId: 'p1' });
    const c2 = makeConv('c2', { title: '待审批会话', projectId: 'p1' });
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[c1, c2]}
        projects={[makeProject('p1', { name: '论文' })]}
        activityByConversation={{ c1: 'running', c2: 'approval' }}
      />,
    );
    const running = screen.getByTestId('conversation-row-status-c1');
    expect(running).toHaveAttribute('data-status', 'running');
    expect(running).toHaveAttribute('aria-label', '运行中');
    const approval = screen.getByTestId('conversation-row-status-c2');
    expect(approval).toHaveAttribute('data-status', 'approval');
    expect(approval).toHaveAttribute('aria-label', '待审批');
  });

  it('项目 / 最近视图切换：最近视图平铺并标注项目，不渲染项目分组', () => {
    const onViewModeChange = vi.fn();
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[
          makeConv('c1', { title: '项目会话', projectId: 'p1' }),
          makeConv('c2', { title: '散会话' }),
        ]}
        projects={[makeProject('p1', { name: '论文' })]}
        viewMode="recent"
        onViewModeChange={onViewModeChange}
      />,
    );
    const recent = screen.getByTestId('sidebar-recent');
    expect(within(recent).getByText('项目会话')).toBeInTheDocument();
    expect(within(recent).getByTestId('conversation-row-project-c1')).toHaveTextContent('论文');
    expect(screen.queryByTestId('project-section-p1')).toBeNull();
    expect(screen.getByTestId('sidebar-view-recent')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('sidebar-view-projects'));
    expect(onViewModeChange).toHaveBeenCalledWith('projects');
  });

  it('拖拽会话到项目分组 / 未分组触发回调', () => {
    const store: Record<string, string> = {};
    const dataTransfer = {
      setData: (key: string, value: string) => {
        store[key] = value;
      },
      getData: (key: string) => store[key] ?? '',
      effectAllowed: '',
    };
    const onDropConversation = vi.fn();
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[
          makeConv('c1', { title: '项目会话', projectId: 'p1' }),
          makeConv('c2', { title: '散会话' }),
        ]}
        projects={[makeProject('p1', { name: '论文' })]}
        onDropConversation={onDropConversation}
      />,
    );

    fireEvent.dragStart(screen.getByTestId('conversation-row-c2'), { dataTransfer });
    fireEvent.dragOver(screen.getByTestId('project-section-p1'), { dataTransfer });
    fireEvent.drop(screen.getByTestId('project-section-p1'), { dataTransfer });
    expect(onDropConversation).toHaveBeenCalledWith('c2', 'p1');

    onDropConversation.mockClear();
    fireEvent.dragStart(screen.getByTestId('conversation-row-c1'), { dataTransfer });
    fireEvent.drop(screen.getByTestId('sidebar-ungrouped'), { dataTransfer });
    expect(onDropConversation).toHaveBeenCalledWith('c1', null);
  });
});
