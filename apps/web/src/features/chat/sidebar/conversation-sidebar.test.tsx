// @vitest-environment jsdom
import { fireEvent, screen } from '@testing-library/react';
import { beforeAll, describe, expect, it, vi } from 'vitest';
import { renderWithProviders } from '@/test/render';
import { ConversationSidebar } from './conversation-sidebar';

beforeAll(() => {
  Object.defineProperty(window, 'matchMedia', {
    configurable: true,
    value: (query: string) => ({ matches: query.includes('max-width: 767px'), media: query,
      addEventListener: vi.fn(), removeEventListener: vi.fn() }),
  });
});

describe('ConversationSidebar 窄屏', () => {
  it('默认图标条，可展开并在选择会话后收起', () => {
    const onSelect = vi.fn();
    renderWithProviders(<ConversationSidebar conversations={[{ id: 'c1', title: '会话一' } as never]}
      activeId={null} onSelect={onSelect} onNew={vi.fn()} onRename={vi.fn()} onDelete={vi.fn()} />);
    const sidebar = screen.getByTestId('conversation-sidebar');
    expect(sidebar.getAttribute('data-collapsed')).toBe('true');
    expect(screen.queryByText('会话一')).toBeNull();
    fireEvent.click(screen.getByTestId('conversation-sidebar-toggle'));
    expect(sidebar.getAttribute('data-collapsed')).toBe('false');
    fireEvent.click(screen.getByText('会话一'));
    expect(onSelect).toHaveBeenCalledWith('c1');
    expect(sidebar.getAttribute('data-collapsed')).toBe('true');
  });
});
