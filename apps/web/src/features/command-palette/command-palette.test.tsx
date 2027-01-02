// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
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
    { id: 'nav:tasks', label: '前往任务', group: 'navigation', action: vi.fn() },
    { id: 'nav:chat', label: '前往对话', group: 'navigation', action: vi.fn() },
    { id: 'set:theme', label: '切换主题', group: 'settings', action: vi.fn() },
    { id: 'test:nine', label: '第九条', group: 'help', action: vi.fn() },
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

  it('固定/取消固定与清空最近使用：固定区置顶、最近去重、刷新后保留且清空不影响固定', async () => {
    const first = renderWithProviders(
      <CommandPalette open onOpenChange={vi.fn()} navigate={vi.fn()} />,
    );
    await screen.findByTestId('command-input');
    fireEvent.click(screen.getByTestId('command-item-test:one'));
    fireEvent.click(screen.getByTestId('command-item-test:two'));
    await waitFor(() => expect(screen.getByTestId('command-recent')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('command-pin-test:one'));
    await waitFor(() => expect(screen.getByTestId('command-pinned')).toBeInTheDocument());
    expect(
      within(screen.getByTestId('command-pinned')).getByTestId('command-item-test:one'),
    ).toBeInTheDocument();
    const recent = screen.getByTestId('command-recent');
    expect(within(recent).queryByTestId('command-item-test:one')).not.toBeInTheDocument();
    expect(within(recent).getByTestId('command-item-test:two')).toBeInTheDocument();
    expect(screen.getByTestId('command-pin-test:one')).toHaveAttribute('aria-pressed', 'true');
    expect(window.localStorage.getItem('wbfm.commandPalette.pinned')).toBe('["test:one"]');
    first.unmount();

    renderWithProviders(<CommandPalette open onOpenChange={vi.fn()} navigate={vi.fn()} />);
    await waitFor(() => expect(screen.getByTestId('command-pinned')).toBeInTheDocument());
    expect(
      within(screen.getByTestId('command-pinned')).getByTestId('command-item-test:one'),
    ).toBeInTheDocument();
    expect(screen.getByTestId('command-pin-test:one')).toHaveAttribute('aria-pressed', 'true');

    fireEvent.click(screen.getByTestId('command-recent-clear'));
    await waitFor(() =>
      expect(screen.queryByTestId('command-recent')).not.toBeInTheDocument(),
    );
    expect(window.localStorage.getItem('wbfm.commandPalette.recent')).toBeNull();
    expect(screen.getByTestId('command-pinned')).toBeInTheDocument();
    expect(window.localStorage.getItem('wbfm.commandPalette.pinned')).toBe('["test:one"]');

    fireEvent.click(screen.getByTestId('command-pin-test:one'));
    await waitFor(() =>
      expect(screen.queryByTestId('command-pinned')).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('command-pin-test:one')).toHaveAttribute('aria-pressed', 'false');
    expect(window.localStorage.getItem('wbfm.commandPalette.pinned')).toBeNull();
  });

  it('最多固定 8 个：第 9 个给出上限提示且不改变固定集合', async () => {
    renderWithProviders(<CommandPalette open onOpenChange={vi.fn()} navigate={vi.fn()} />);
    await screen.findByTestId('command-input');
    for (const id of [
      'test:one',
      'test:two',
      'help:shortcuts',
      'help:search',
      'conv:new',
      'nav:approvals',
      'nav:settings',
      'set:theme',
    ]) {
      fireEvent.click(screen.getByTestId(`command-pin-${id}`));
    }
    await waitFor(() =>
      expect(
        within(screen.getByTestId('command-pinned')).getAllByRole('option'),
      ).toHaveLength(8),
    );
    expect(screen.getByTestId('command-pin-test:nine')).toHaveAttribute('aria-disabled', 'true');

    fireEvent.click(screen.getByTestId('command-pin-test:nine'));
    expect(await screen.findByTestId('command-palette-notice')).toHaveTextContent(
      '最多固定 8 个命令，请先取消一个',
    );
    expect(
      within(screen.getByTestId('command-pinned')).getAllByRole('option'),
    ).toHaveLength(8);
    const stored = JSON.parse(
      window.localStorage.getItem('wbfm.commandPalette.pinned') ?? '[]',
    ) as string[];
    expect(stored).toHaveLength(8);
    expect(stored).not.toContain('test:nine');
  });

  it('固定星标列与清空最近按钮位于 listbox 之外，保持 combobox/listbox 语义', async () => {
    renderWithProviders(<CommandPalette open onOpenChange={vi.fn()} navigate={vi.fn()} />);
    await screen.findByTestId('command-input');
    fireEvent.click(screen.getByTestId('command-item-test:one'));
    await waitFor(() => expect(screen.getByTestId('command-recent')).toBeInTheDocument());

    const listbox = screen.getByRole('listbox', { name: '命令列表' });
    expect(within(listbox).queryByTestId('command-pin-test:one')).not.toBeInTheDocument();
    expect(within(listbox).queryByTestId('command-recent-clear')).not.toBeInTheDocument();
    expect(screen.getByTestId('command-pin-column')).toContainElement(
      screen.getByTestId('command-pin-test:one'),
    );
    expect(
      screen.getByRole('combobox', { name: '搜索并执行命令' }),
    ).toHaveAttribute('aria-controls', listbox.id);
  });

  it('搜索态固定/最近加权：匹配的已固定与最近命令排在普通分组之前，其余匹配仍按分组', async () => {
    renderWithProviders(<CommandPalette open onOpenChange={vi.fn()} navigate={vi.fn()} />);
    await screen.findByTestId('command-input');

    // 固定「前往对话」；再执行「前往设置」使其成为最近使用
    fireEvent.click(screen.getByTestId('command-item-nav:chat'));
    fireEvent.click(screen.getByTestId('command-pin-nav:chat'));
    fireEvent.click(screen.getByTestId('command-item-nav:settings'));
    fireEvent.change(screen.getByTestId('command-input'), { target: { value: '前往' } });

    const options = screen.getAllByRole('option').map((item) => item.getAttribute('data-testid'));
    expect(options).toEqual([
      'command-item-nav:chat',
      'command-item-nav:settings',
      'command-item-nav:tasks',
    ]);
    const pinned = screen.getByTestId('command-pinned');
    const recent = screen.getByTestId('command-recent');
    expect(within(pinned).getByTestId('command-item-nav:chat')).toBeInTheDocument();
    expect(within(recent).getByTestId('command-item-nav:settings')).toBeInTheDocument();
    expect(within(pinned).queryByTestId('command-item-nav:tasks')).not.toBeInTheDocument();
    expect(within(recent).queryByTestId('command-item-nav:tasks')).not.toBeInTheDocument();
    expect(screen.getByTestId('command-item-nav:tasks')).toBeInTheDocument();
    // 搜索态不显示「清空最近」按钮（避免在结果列表中途清空最近历史）
    expect(screen.queryByTestId('command-recent-clear')).not.toBeInTheDocument();
  });
});
