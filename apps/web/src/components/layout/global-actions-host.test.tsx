// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { SHORTCUT_BINDINGS_STORAGE_KEY } from '@/lib/shortcuts/shortcut-bindings';
import { GlobalActionsHost } from './global-actions-host';

const mocks = vi.hoisted(() => ({
  push: vi.fn(),
  toggleTheme: vi.fn(),
}));

vi.mock('next/navigation', () => ({
  useRouter: () => ({ push: mocks.push }),
}));

vi.mock('@/components/theme/theme-provider', () => ({
  useTheme: () => ({ toggleTheme: mocks.toggleTheme }),
}));

describe('全局动作快捷键（Alt+Shift+A / S / T）', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mocks.push.mockReset();
    mocks.toggleTheme.mockReset();
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('默认绑定：打开审批中心、打开设置、切换主题', () => {
    render(<GlobalActionsHost />);
    fireEvent.keyDown(window, { key: 'A', altKey: true, shiftKey: true });
    expect(mocks.push).toHaveBeenLastCalledWith('/approvals');
    fireEvent.keyDown(window, { key: 'S', altKey: true, shiftKey: true });
    expect(mocks.push).toHaveBeenLastCalledWith('/settings');
    fireEvent.keyDown(window, { key: 'T', altKey: true, shiftKey: true });
    expect(mocks.toggleTheme).toHaveBeenCalledTimes(1);
  });

  it('输入框聚焦与对话框打开时忽略', () => {
    render(<GlobalActionsHost />);
    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: 'T', altKey: true, shiftKey: true });
    expect(mocks.toggleTheme).not.toHaveBeenCalled();
    input.remove();

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    fireEvent.keyDown(window, { key: 'A', altKey: true, shiftKey: true });
    expect(mocks.push).not.toHaveBeenCalled();
    dialog.remove();
  });

  it('自定义改键后仅新组合生效（旧 Alt+Shift+T 不再切换主题）', async () => {
    window.localStorage.setItem(
      SHORTCUT_BINDINGS_STORAGE_KEY,
      JSON.stringify({ toggleTheme: { mod: 'ctrl', key: 'm', shift: true } }),
    );
    render(<GlobalActionsHost />);
    await waitFor(() => {
      fireEvent.keyDown(window, { key: 'T', altKey: true, shiftKey: true });
      expect(mocks.toggleTheme).not.toHaveBeenCalled();
    });
    fireEvent.keyDown(window, { key: 'M', code: 'KeyM', ctrlKey: true, shiftKey: true });
    expect(mocks.toggleTheme).toHaveBeenCalledTimes(1);
  });
});
