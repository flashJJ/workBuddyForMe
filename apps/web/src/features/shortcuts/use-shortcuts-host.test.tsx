// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { SHORTCUTS_OPEN_EVENT, ShortcutsHost } from './use-shortcuts-host';

describe('快捷键浮层窗口内快捷键与作用域说明（UX-06）', () => {
  afterEach(() => {
    delete window.wbfm;
  });

  it('窗口聚焦时 Ctrl+/ 打开浮层，显示系统级全局热键作用域说明；Web 端无桥不显示冲突提示', async () => {
    renderWithProviders(<ShortcutsHost />);
    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true });
    expect(await screen.findByTestId('shortcuts-overlay')).toBeInTheDocument();
    expect(screen.getByTestId('shortcuts-scope-note').textContent).toContain('Ctrl + Alt + Esc');
    expect(screen.queryByTestId('shortcuts-emergency-unavailable')).not.toBeInTheDocument();
  });

  it('急停热键被其他应用占用时浮层提示冲突', async () => {
    const getStatus = vi.fn().mockResolvedValue({ emergencyStop: false });
    window.wbfm = { globalShortcuts: { getStatus } };
    renderWithProviders(<ShortcutsHost />);
    fireEvent.keyDown(window, { key: '/', code: 'Slash', ctrlKey: true });
    expect(await screen.findByTestId('shortcuts-emergency-unavailable')).toBeInTheDocument();
    expect(getStatus).toHaveBeenCalledTimes(1);
  });

  it('CustomEvent shortcuts:open 仍可命令式打开浮层（About 面板等入口），注册成功时不提示冲突', async () => {
    const getStatus = vi.fn().mockResolvedValue({ emergencyStop: true });
    window.wbfm = { globalShortcuts: { getStatus } };
    renderWithProviders(<ShortcutsHost />);
    fireEvent(window, new Event(SHORTCUTS_OPEN_EVENT));
    expect(await screen.findByTestId('shortcuts-overlay')).toBeInTheDocument();
    await waitFor(() => expect(getStatus).toHaveBeenCalled());
    expect(screen.queryByTestId('shortcuts-emergency-unavailable')).not.toBeInTheDocument();
  });
});
