// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import {
  DEFAULT_SHORTCUT_BINDINGS,
  readShortcutBindings,
} from '@/lib/shortcuts/shortcut-bindings';
import { ShortcutsHost, openShortcutsOverlay } from './use-shortcuts-host';

describe('快捷键自定义（UX-06）', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
    delete window.wbfm;
  });

  it('浮层内录制改键：持久化并即时生效，旧键失效、新键可开关浮层', async () => {
    renderWithProviders(<ShortcutsHost />);
    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true });
    expect(await screen.findByTestId('shortcuts-overlay')).toBeInTheDocument();
    // 侧栏组默认键位直接显示（可自定义）
    expect(screen.getByTestId('shortcut-keys-sidebarViewProjects').textContent).toBe('Alt + 1');
    expect(screen.getByTestId('shortcut-keys-newConversation').textContent).toBe(
      'Alt + Shift + N',
    );

    fireEvent.click(screen.getByTestId('shortcuts-edit-toggle'));
    expect(screen.getByTestId('shortcuts-customize-note').textContent).toContain('可自定义');
    expect(screen.getByTestId('shortcuts-customize-note').textContent).toContain('急停固定');

    // 把快捷键浮层改为 Ctrl+Shift+O
    fireEvent.click(screen.getByTestId('shortcuts-record-shortcutsOverlay'));
    fireEvent.keyDown(window, { key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-shortcutsOverlay').textContent).toBe(
        'Ctrl + Shift + O',
      ),
    );
    expect(readShortcutBindings(window.localStorage).shortcutsOverlay).toEqual({
      mod: 'ctrl',
      key: 'o',
      shift: true,
    });

    // 把命令面板改为 Ctrl+Shift+P
    fireEvent.click(screen.getByTestId('shortcuts-record-commandPalette'));
    fireEvent.keyDown(window, { key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-commandPalette').textContent).toBe('Ctrl + Shift + P'),
    );

    // 侧栏快捷键同样可改键（Alt 组）
    fireEvent.click(screen.getByTestId('shortcuts-record-sidebarViewRecent'));
    fireEvent.keyDown(window, { key: 'R', code: 'KeyR', altKey: true, shiftKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-sidebarViewRecent').textContent).toBe(
        'Alt + Shift + R',
      ),
    );
    expect(readShortcutBindings(window.localStorage).sidebarViewRecent).toEqual({
      mod: 'alt',
      key: 'r',
      shift: true,
    });

    // 新增全局动作快捷键同样可改键（默认 Alt+Shift+T → Alt+Shift+M）
    fireEvent.click(screen.getByTestId('shortcuts-record-toggleTheme'));
    fireEvent.keyDown(window, { key: 'M', code: 'KeyM', altKey: true, shiftKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-toggleTheme').textContent).toBe('Alt + Shift + M'),
    );
    expect(readShortcutBindings(window.localStorage).toggleTheme).toEqual({
      mod: 'alt',
      key: 'm',
      shift: true,
    });
    fireEvent.click(screen.getByTestId('shortcuts-edit-toggle'));

    // 新快捷键关闭浮层
    fireEvent.keyDown(window, { key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true });
    await waitFor(() =>
      expect(screen.queryByTestId('shortcuts-overlay')).not.toBeInTheDocument(),
    );
    // 旧 Ctrl+/ 不再打开
    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true });
    await new Promise((resolve) => setTimeout(resolve, 30));
    expect(screen.queryByTestId('shortcuts-overlay')).not.toBeInTheDocument();
    // 新快捷键重新打开
    fireEvent.keyDown(window, { key: 'O', code: 'KeyO', ctrlKey: true, shiftKey: true });
    expect(await screen.findByTestId('shortcuts-overlay')).toBeInTheDocument();
  });

  it('冲突与非法键提示且不改绑定；Esc 取消录制；恢复默认清除自定义', async () => {
    renderWithProviders(<ShortcutsHost />);
    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true });
    await screen.findByTestId('shortcuts-overlay');
    fireEvent.click(screen.getByTestId('shortcuts-edit-toggle'));

    // 与全局检索默认 Ctrl+Shift+F 冲突
    fireEvent.click(screen.getByTestId('shortcuts-record-commandPalette'));
    fireEvent.keyDown(window, { key: 'F', code: 'KeyF', ctrlKey: true, shiftKey: true });
    expect((await screen.findByTestId('shortcuts-error')).textContent).toContain('打开全局检索');
    expect(screen.getByTestId('shortcut-keys-commandPalette').textContent).toBe('Ctrl + K');

    // 非法：无 Ctrl/Cmd 的单键
    fireEvent.keyDown(window, { key: 'k', code: 'KeyK' });
    expect(screen.getByTestId('shortcuts-error').textContent).toContain('仅支持');
    expect(readShortcutBindings(window.localStorage)).toEqual(DEFAULT_SHORTCUT_BINDINGS);

    // Esc 取消录制并清空错误
    fireEvent.keyDown(window, { key: 'Escape', code: 'Escape' });
    await waitFor(() =>
      expect(screen.queryByTestId('shortcuts-error')).not.toBeInTheDocument(),
    );
    expect(screen.getByTestId('shortcuts-overlay')).toBeInTheDocument();

    // 改键成功后恢复默认
    fireEvent.click(screen.getByTestId('shortcuts-record-commandPalette'));
    fireEvent.keyDown(window, { key: 'P', code: 'KeyP', ctrlKey: true, shiftKey: true });
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-commandPalette').textContent).toBe('Ctrl + Shift + P'),
    );
    fireEvent.click(screen.getByTestId('shortcuts-reset'));
    await waitFor(() =>
      expect(screen.getByTestId('shortcut-keys-commandPalette').textContent).toBe('Ctrl + K'),
    );
    expect(readShortcutBindings(window.localStorage)).toEqual(DEFAULT_SHORTCUT_BINDINGS);
  });

  it('命令面板入口：openShortcutsOverlay({ edit: true }) 直达改键模式；关闭后快捷键重开回到查看模式', async () => {
    renderWithProviders(<ShortcutsHost />);
    act(() => openShortcutsOverlay({ edit: true }));
    expect(await screen.findByTestId('shortcuts-overlay')).toBeInTheDocument();
    // 直达编辑：每个可自定义动作直接出现「修改」录制按钮与说明，无需再点「自定义」
    expect(screen.getByTestId('shortcuts-record-commandPalette')).toBeInTheDocument();
    expect(screen.getByTestId('shortcuts-customize-note')).toBeInTheDocument();

    // 用快捷键关闭浮层后重置改键请求
    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true });
    await waitFor(() =>
      expect(screen.queryByTestId('shortcuts-overlay')).not.toBeInTheDocument(),
    );

    // 快捷键重开：回到查看模式（不再显示录制按钮）
    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true });
    expect(await screen.findByTestId('shortcuts-overlay')).toBeInTheDocument();
    expect(screen.queryByTestId('shortcuts-record-commandPalette')).not.toBeInTheDocument();
  });

  it('编辑模式导入配置：合法 JSON 写入并即时生效；非法 JSON/格式报错且不改绑定', async () => {
    renderWithProviders(<ShortcutsHost />);
    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true });
    await screen.findByTestId('shortcuts-overlay');
    fireEvent.click(screen.getByTestId('shortcuts-edit-toggle'));
    const input = screen.getByTestId('shortcuts-import-input');
    const setFile = (text: string) =>
      Object.defineProperty(input, 'files', {
        value: [{ text: async () => text }],
        configurable: true,
      });

    setFile(
      JSON.stringify({
        version: 1,
        exportedAt: '2027-01-02T00:00:00.000Z',
        bindings: { toggleTheme: { mod: 'alt', key: 'm', shift: true } },
      }),
    );
    fireEvent.change(input);
    await waitFor(() =>
      expect(screen.getByTestId('shortcuts-notice').textContent).toContain(
        '已导入快捷键配置（1 项自定义）',
      ),
    );
    expect(screen.getByTestId('shortcut-keys-toggleTheme').textContent).toBe('Alt + Shift + M');
    expect(readShortcutBindings(window.localStorage).toggleTheme).toEqual({
      mod: 'alt',
      key: 'm',
      shift: true,
    });

    setFile('{bad');
    fireEvent.change(input);
    await waitFor(() =>
      expect(screen.getByTestId('shortcuts-error').textContent).toContain('不是有效的 JSON'),
    );
    expect(readShortcutBindings(window.localStorage).toggleTheme).toEqual({
      mod: 'alt',
      key: 'm',
      shift: true,
    });

    setFile(JSON.stringify({ nope: 1 }));
    fireEvent.change(input);
    await waitFor(() =>
      expect(screen.getByTestId('shortcuts-error').textContent).toContain(
        '未找到可识别的快捷键配置',
      ),
    );
  });

  it('编辑模式导出配置：下载 wbfm-shortcuts.json 并显示状态', async () => {
    const createObjectURL = vi.fn(() => 'blob:shortcuts');
    const revokeObjectURL = vi.fn();
    Object.defineProperty(URL, 'createObjectURL', {
      value: createObjectURL,
      configurable: true,
    });
    Object.defineProperty(URL, 'revokeObjectURL', {
      value: revokeObjectURL,
      configurable: true,
    });
    const clickSpy = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    renderWithProviders(<ShortcutsHost />);
    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true });
    await screen.findByTestId('shortcuts-overlay');
    fireEvent.click(screen.getByTestId('shortcuts-edit-toggle'));
    fireEvent.click(screen.getByTestId('shortcuts-export'));
    await waitFor(() =>
      expect(screen.getByTestId('shortcuts-notice').textContent).toContain('已导出快捷键配置'),
    );
    expect(createObjectURL).toHaveBeenCalledTimes(1);
    expect(clickSpy).toHaveBeenCalled();
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:shortcuts');
    clickSpy.mockRestore();
  });
});
