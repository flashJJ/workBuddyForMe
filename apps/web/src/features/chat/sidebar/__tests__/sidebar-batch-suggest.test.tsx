// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { ConversationSidebar } from '../conversation-sidebar';
import { installMatchMedia, makeConv } from './sidebar-fixtures';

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

describe('v7.47 ConversationSidebar · 未分组批量建议入口', () => {
  it('点击未分组头部的 AI 批量建议触发回调', () => {
    const onSuggestUngrouped = vi.fn();
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[makeConv('c1', { title: '散会话', projectId: null })]}
        onSuggestUngrouped={onSuggestUngrouped}
      />,
    );
    fireEvent.click(screen.getByTestId('ungrouped-suggest-batch'));
    expect(onSuggestUngrouped).toHaveBeenCalledTimes(1);
  });

  it('未提供回调时不渲染入口', () => {
    renderWithProviders(
      <ConversationSidebar
        {...baseProps}
        conversations={[makeConv('c1', { title: '散会话', projectId: null })]}
      />,
    );
    expect(screen.queryByTestId('ungrouped-suggest-batch')).toBeNull();
  });
});
