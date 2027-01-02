// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import {
  DEFAULT_SHORTCUT_BINDINGS,
  readShortcutBindings,
} from '@/lib/shortcuts/shortcut-bindings';
import { ShortcutsHost } from './use-shortcuts-host';

async function openEditMode() {
  renderWithProviders(<ShortcutsHost />);
  fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true });
  await screen.findByTestId('shortcuts-overlay');
  fireEvent.click(screen.getByTestId('shortcuts-edit-toggle'));
}

describe('快捷键单项恢复默认（UX-06 收尾）', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
    delete window.wbfm;
  });

  it('只还原所选动作，其余自定义保留；恢复后该项不再显示还原按钮', async () => {
    await openEditMode();
    expect(screen.getByTestId('shortcuts-customize-note').textContent).toContain(
      '已自定义的动作可点 ↺ 恢复此项默认',
    );
    expect(screen.queryByTestId('shortcuts-restore-commandPalette')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('shortcuts-record-commandPalette'));
    fireEvent.keyDown(window, { key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-commandPalette').textContent).toBe('Ctrl + Shift + P'),
    );
    fireEvent.click(screen.getByTestId('shortcuts-record-toggleTheme'));
    fireEvent.keyDown(window, { key: 'M', code: 'KeyM', altKey: true, shiftKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-toggleTheme').textContent).toBe('Alt + Shift + M'),
    );
    expect(screen.getByTestId('shortcuts-restore-commandPalette')).toBeInTheDocument();
    expect(screen.getByTestId('shortcuts-restore-toggleTheme')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('shortcuts-restore-commandPalette'));
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-commandPalette').textContent).toBe('Ctrl + K'),
    );
    expect(screen.getByTestId('shortcuts-notice').textContent).toBe(
      '已恢复「打开命令面板」的默认快捷键',
    );
    expect(screen.getByTestId('shortcut-keys-toggleTheme').textContent).toBe('Alt + Shift + M');
    expect(screen.queryByTestId('shortcuts-restore-commandPalette')).not.toBeInTheDocument();
    expect(screen.getByTestId('shortcuts-restore-toggleTheme')).toBeInTheDocument();
    expect(readShortcutBindings(window.localStorage)).toEqual({
      ...DEFAULT_SHORTCUT_BINDINGS,
      toggleTheme: { mod: 'alt', key: 'm', shift: true },
    });
  });

  it('默认键被其他动作占用时提示冲突且不改绑定；占用者恢复后即可还原', async () => {
    await openEditMode();
    fireEvent.click(screen.getByTestId('shortcuts-record-shortcutsOverlay'));
    fireEvent.keyDown(window, { key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-shortcutsOverlay').textContent).toBe(
        'Ctrl + Shift + O',
      ),
    );
    fireEvent.click(screen.getByTestId('shortcuts-record-globalSearch'));
    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-globalSearch').textContent).toBe('Ctrl + /'),
    );
    expect(readShortcutBindings(window.localStorage).globalSearch).toEqual({
      mod: 'ctrl',
      key: '/',
      shift: false,
    });

    fireEvent.click(screen.getByTestId('shortcuts-restore-shortcutsOverlay'));
    await waitFor(() =>
      expect(screen.getByTestId('shortcuts-error').textContent).toContain(
        '无法恢复默认：该键位已被「打开全局检索」占用',
      ),
    );
    expect(screen.getByTestId('shortcut-keys-shortcutsOverlay').textContent).toBe(
      'Ctrl + Shift + O',
    );
    expect(readShortcutBindings(window.localStorage).shortcutsOverlay).toEqual({
      mod: 'ctrl',
      key: 'o',
      shift: true,
    });

    fireEvent.click(screen.getByTestId('shortcuts-restore-globalSearch'));
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-globalSearch').textContent).toBe(
        'Ctrl + Shift + F',
      ),
    );
    expect(screen.getByTestId('shortcuts-notice').textContent).toBe(
      '已恢复「打开全局检索」的默认快捷键',
    );
    expect(screen.queryByTestId('shortcuts-error')).not.toBeInTheDocument();
    expect(screen.getByTestId('shortcut-keys-shortcutsOverlay').textContent).toBe(
      'Ctrl + Shift + O',
    );

    fireEvent.click(screen.getByTestId('shortcuts-restore-shortcutsOverlay'));
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-shortcutsOverlay').textContent).toBe('Ctrl + /'),
    );
    expect(screen.getByTestId('shortcuts-notice').textContent).toBe(
      '已恢复「查看快捷键」的默认快捷键',
    );
    expect(readShortcutBindings(window.localStorage)).toEqual(DEFAULT_SHORTCUT_BINDINGS);
  });
});
