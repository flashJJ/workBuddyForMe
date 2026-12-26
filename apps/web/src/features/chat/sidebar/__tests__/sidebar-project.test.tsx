// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, within } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { ConversationSidebar } from '../conversation-sidebar';
import { installMatchMedia, makeConv, makeProject } from './sidebar-fixtures';

let media: { setNarrow: (value: boolean) => void };

beforeEach(() => {
  window.localStorage.clear();
  media = installMatchMedia();
});

const baseProps = {
  activeId: null,
  onSelect: vi.fn(),
  onNew: vi.fn(),
  onRename: vi.fn(),
  onDelete: vi.fn(),
} as const;

describe('ConversationSidebar · 项目分组', () => {
  it('按项目分组 + 未分组渲染，含会话数与空项目提示', () => {
    const projects = [
      makeProject('p1', { name: '论文', emoji: '📚', conversationCount: 1 }),
      makeProject('p2', { name: '空项目', conversationCount: 0 }),
    ];
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[
          makeConv('c1', { title: '项目会话', projectId: 'p1' }),
          makeConv('c2', { title: '散会话' }),
        ]}
        projects={projects}
      />,
    );

    const section = screen.getByTestId('project-section-p1');
    expect(within(section).getByText('论文')).toBeInTheDocument();
    expect(within(section).getByText('项目会话')).toBeInTheDocument();
    expect(screen.getByTestId('project-count-p1')).toHaveTextContent('1');
    expect(within(screen.getByTestId('project-section-p2')).getByText('暂无对话')).toBeInTheDocument();
    const ungrouped = screen.getByTestId('sidebar-ungrouped');
    expect(within(ungrouped).getByText('散会话')).toBeInTheDocument();
    expect(within(ungrouped).queryByText('项目会话')).toBeNull();
    expect(screen.getByTestId('ungrouped-count')).toHaveTextContent('1');
  });

  it('项目头部可新建对话、编辑、置顶与归档', () => {
    const p1 = makeProject('p1', { name: '论文', emoji: '📚', pinned: true });
    const onNewInProject = vi.fn();
    const onEditProject = vi.fn();
    const onToggleProjectPin = vi.fn();
    const onToggleProjectArchive = vi.fn();
    const onAssignHistory = vi.fn();
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[]}
        projects={[p1]}
        onNewInProject={onNewInProject}
        onEditProject={onEditProject}
        onToggleProjectPin={onToggleProjectPin}
        onToggleProjectArchive={onToggleProjectArchive}
        onAssignHistory={onAssignHistory}
      />,
    );

    fireEvent.click(screen.getByTestId('project-new-p1'));
    expect(onNewInProject).toHaveBeenCalledWith(p1);

    fireEvent.click(screen.getByTestId('project-more-p1'));
    fireEvent.click(screen.getByTestId('project-edit-p1'));
    expect(onEditProject).toHaveBeenCalledWith(p1);

    fireEvent.click(screen.getByTestId('project-more-p1'));
    expect(screen.getByTestId('project-pin-p1')).toHaveTextContent('取消置顶');
    fireEvent.click(screen.getByTestId('project-pin-p1'));
    expect(onToggleProjectPin).toHaveBeenCalledWith(p1);

    fireEvent.click(screen.getByTestId('project-more-p1'));
    fireEvent.click(screen.getByTestId('project-archive-p1'));
    expect(onToggleProjectArchive).toHaveBeenCalledWith(p1);

    fireEvent.click(screen.getByTestId('project-more-p1'));
    fireEvent.click(screen.getByTestId('project-assign-history-p1'));
    expect(onAssignHistory).toHaveBeenCalledWith(p1);
  });

  it('项目可折叠并记忆到 localStorage；新会话进入项目时自动展开', () => {
    const p1 = makeProject('p1', { name: '论文', emoji: '📚' });
    const conversations = [makeConv('c1', { title: '项目会话', projectId: 'p1' })];
    const { rerender } = renderWithProviders(
      <ConversationSidebar {...baseProps} conversations={conversations} projects={[p1]} />,
    );

    fireEvent.click(screen.getByTestId('project-toggle-p1'));
    expect(screen.queryByText('项目会话')).toBeNull();
    expect(window.localStorage.getItem('wbfm.chat.sidebar.project.p1.collapsed')).toBe('1');
    fireEvent.click(screen.getByTestId('project-toggle-p1'));
    expect(screen.getByText('项目会话')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('project-toggle-p1'));
    expect(screen.queryByText('项目会话')).toBeNull();
    rerender(
      <ConversationSidebar
        {...baseProps}
        conversations={conversations}
        projects={[p1]}
        activeId="c1"
      />,
    );
    expect(screen.getByText('项目会话')).toBeInTheDocument();
  });
});

describe('ConversationSidebar · 窄屏与项目分组', () => {
  it('窄屏图标条可展开到项目分组，选择会话后收起；折叠条搜索可展开并打开搜索', () => {
    media.setNarrow(true);
    const onSelect = vi.fn();
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        onSelect={onSelect}
        conversations={[makeConv('c1', { title: '项目会话', projectId: 'p1' })]}
        projects={[makeProject('p1', { name: '论文', emoji: '📚' })]}
      />,
    );

    const sidebar = screen.getByTestId('conversation-sidebar');
    expect(sidebar.getAttribute('data-collapsed')).toBe('true');
    fireEvent.click(screen.getByTestId('conversation-sidebar-toggle'));
    expect(sidebar.getAttribute('data-collapsed')).toBe('false');
    expect(screen.getByTestId('project-section-p1')).toBeInTheDocument();
    fireEvent.click(screen.getByText('项目会话'));
    expect(onSelect).toHaveBeenCalledWith('c1');
    expect(sidebar.getAttribute('data-collapsed')).toBe('true');

    fireEvent.click(screen.getByTestId('conversation-search-collapsed'));
    expect(sidebar.getAttribute('data-collapsed')).toBe('false');
    expect(screen.getByTestId('conversation-search-input')).toBeInTheDocument();
  });
});
