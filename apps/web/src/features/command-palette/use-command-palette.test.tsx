// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { SHORTCUT_BINDINGS_STORAGE_KEY } from '@/lib/shortcuts/shortcut-bindings';
import { openGlobalSearch } from '@/features/global-search';
import { openShortcutsOverlay } from '@/features/shortcuts';
import { CommandPaletteHost } from './use-command-palette';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('./command-palette', () => ({
  CommandPalette: ({ open }: { open: boolean }) => (
    <div data-testid="command-palette-stub" data-open={String(open)} />
  ),
}));

describe('命令面板窗口内快捷键（UX-06）', () => {
  beforeEach(() => {
    window.localStorage.clear();
    window.localStorage.setItem('wbfm.commandPalette.hinted', '1');
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('窗口聚焦时 Ctrl+K / Cmd+K 切换面板开关；无修饰键不触发', () => {
    renderWithProviders(<CommandPaletteHost />);
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'false');
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'true');
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'false');
    fireEvent.keyDown(window, { key: 'k' });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'false');
  });

  it('自定义命令面板快捷键后仅新组合键生效（Ctrl+K 不再打开）', () => {
    window.localStorage.setItem(
      SHORTCUT_BINDINGS_STORAGE_KEY,
      JSON.stringify({ commandPalette: { mod: 'ctrl', key: 'p', shift: true } }),
    );
    renderWithProviders(<CommandPaletteHost />);
    fireEvent.keyDown(window, { key: 'k', code: 'KeyK', ctrlKey: true });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'false');
    fireEvent.keyDown(window, { key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'true');
  });

  it('快捷键浮层 / 全局检索打开时自动收起面板（两者 z-51 低于面板 z-70，避免被遮挡）', () => {
    renderWithProviders(<CommandPaletteHost />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'true');

    act(() => openShortcutsOverlay({ edit: true }));
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'false');

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'true');
    act(() => openGlobalSearch());
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'false');
  });

  it('面板打开时直接按全局检索 / 快捷键浮层快捷键也会先收起面板', () => {
    renderWithProviders(<CommandPaletteHost />);
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'true');

    fireEvent.keyDown(window, { key: 'f', code: 'KeyF', ctrlKey: true, shiftKey: true });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'false');

    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'true');
    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'false');
  });
});
