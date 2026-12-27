// @vitest-environment jsdom
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { ConversationSidebar } from '../conversation-sidebar';

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({
      matches: false,
      media: query,
      addEventListener: vi.fn(),
      removeEventListener: vi.fn(),
    }),
  });
});

const baseProps = {
  conversations: [],
  activeId: null,
  onSelect: vi.fn(),
  onNew: vi.fn(),
  onRename: vi.fn(),
  onDelete: vi.fn(),
};

describe('v7.59 ConversationSidebar · 桌宠指挥模式入口', () => {
  it('展开态显示入口并触发回调；未提供回调时不显示', () => {
    const onOpenOps = vi.fn();
    const { unmount } = renderWithProviders(
      <ConversationSidebar {...baseProps} onOpenOps={onOpenOps} />,
    );
    const entry = screen.getByTestId('ops-mode-open');
    expect(entry).toHaveTextContent('桌宠指挥模式');
    fireEvent.click(entry);
    expect(onOpenOps).toHaveBeenCalledTimes(1);
    unmount();
    renderWithProviders(<ConversationSidebar {...baseProps} />);
    expect(screen.queryByTestId('ops-mode-open')).toBeNull();
  });

  it('收起状态图标条保留入口，进入中禁用', () => {
    window.localStorage.setItem('wbfm.chat.conversationSidebar.collapsed', '1');
    const onOpenOps = vi.fn();
    renderWithProviders(
      <ConversationSidebar {...baseProps} onOpenOps={onOpenOps} opsOpening />,
    );
    const entry = screen.getByTestId('ops-mode-open');
    expect(entry).toHaveAttribute('aria-label', '正在进入…');
    expect(entry).toBeDisabled();
    expect(screen.getByTestId('conversation-sidebar')).toHaveAttribute('data-collapsed', 'true');
    window.localStorage.removeItem('wbfm.chat.conversationSidebar.collapsed');
  });
});
