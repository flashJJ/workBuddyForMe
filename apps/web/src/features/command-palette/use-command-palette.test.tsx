// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { SHORTCUT_BINDINGS_STORAGE_KEY } from '@/lib/shortcuts/shortcut-bindings';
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
});
