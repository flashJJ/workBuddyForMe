// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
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

describe('v7.45 ConversationSidebar · 项目概览入口', () => {
  it('项目菜单点击项目概览回调对应项目', () => {
    const project = makeProject('p1', { name: '论文' });
    const onViewProject = vi.fn();
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[makeConv('c1', { title: '项目会话', projectId: 'p1' })]}
        projects={[project]}
        onViewProject={onViewProject}
      />,
    );
    fireEvent.click(screen.getByTestId('project-more-p1'));
    fireEvent.click(screen.getByTestId('project-overview-p1'));
    expect(onViewProject).toHaveBeenCalledWith(project);
  });

  it('未提供项目概览回调时不渲染入口', () => {
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[makeConv('c1', { title: '项目会话', projectId: 'p1' })]}
        projects={[makeProject('p1', { name: '论文' })]}
      />,
    );
    fireEvent.click(screen.getByTestId('project-more-p1'));
    expect(screen.queryByTestId('project-overview-p1')).toBeNull();
  });
});
