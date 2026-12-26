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
