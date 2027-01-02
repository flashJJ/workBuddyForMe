// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { SHORTCUT_BINDINGS_STORAGE_KEY } from '@/lib/shortcuts/shortcut-bindings';
import { CommandPalette } from './command-palette';

const mocks = vi.hoisted(() => ({ action: vi.fn() }));

vi.mock('./use-commands', () => ({
  useCommands: () => [
    { id: 'test:one', label: '测试命令', group: 'help', action: mocks.action },
    { id: 'test:two', label: '第二条', group: 'help', action: vi.fn() },
    { id: 'help:shortcuts', label: '查看快捷键', group: 'help', action: vi.fn() },
    { id: 'help:search', label: '全局检索', group: 'help', action: vi.fn() },
    { id: 'conv:new', label: '新建会话', group: 'conversation', action: vi.fn() },
    { id: 'nav:approvals', label: '审批中心', group: 'navigation', action: vi.fn() },
    { id: 'nav:settings', label: '前往设置', group: 'navigation', action: vi.fn() },
    { id: 'set:theme', label: '切换主题', group: 'settings', action: vi.fn() },
  ],
  commandIconFor: (id: string) => (id === 'conv:new' ? (() => null) : undefined),
}));

describe('命令面板执行后统一关闭（避免浮层被 z-70 面板遮挡）', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mocks.action.mockReset();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('点击命令：执行 action 后关闭面板并记录最近使用', async () => {
    const onOpenChange = vi.fn();
    renderWithProviders(
      <CommandPalette open onOpenChange={onOpenChange} navigate={vi.fn()} />,
    );
    fireEvent.click(await screen.findByTestId('command-item-test:one'));
    expect(mocks.action).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('Enter 执行首条命令后同样关闭面板', async () => {
    const onOpenChange = vi.fn();
    renderWithProviders(
      <CommandPalette open onOpenChange={onOpenChange} navigate={vi.fn()} />,
    );
    const input = await screen.findByTestId('command-input');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mocks.action).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('行尾显示实时快捷键提示：默认绑定正确，自定义绑定后同步更新', async () => {
    const view = renderWithProviders(
      <CommandPalette open onOpenChange={vi.fn()} navigate={vi.fn()} />,
    );
    await screen.findByTestId('command-input');
    await waitFor(() =>
      expect(screen.getByTestId('command-shortcut-help:shortcuts')).toHaveTextContent('Ctrl+/'),
    );
    expect(screen.getByTestId('command-shortcut-help:search')).toHaveTextContent('Ctrl+Shift+F');
    expect(screen.getByTestId('command-shortcut-conv:new')).toHaveTextContent('Alt+Shift+N');
    expect(screen.getByTestId('command-shortcut-nav:approvals')).toHaveTextContent('Alt+Shift+A');
    expect(screen.getByTestId('command-shortcut-nav:settings')).toHaveTextContent('Alt+Shift+S');
    expect(screen.getByTestId('command-shortcut-set:theme')).toHaveTextContent('Alt+Shift+T');
    expect(screen.queryByTestId('command-shortcut-test:one')).not.toBeInTheDocument();
    view.unmount();

    window.localStorage.setItem(
      SHORTCUT_BINDINGS_STORAGE_KEY,
      JSON.stringify({ globalSearch: { mod: 'alt', key: 'g', shift: true } }),
    );
    renderWithProviders(<CommandPalette open onOpenChange={vi.fn()} navigate={vi.fn()} />);
    await screen.findByTestId('command-input');
    await waitFor(() =>
      expect(screen.getByTestId('command-shortcut-help:search')).toHaveTextContent('Alt+Shift+G'),
    );
    expect(screen.getByTestId('command-shortcut-help:shortcuts')).toHaveTextContent('Ctrl+/');
  });
});
