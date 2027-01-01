// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, renderHook } from '@testing-library/react';
import { SHORTCUT_BINDINGS_STORAGE_KEY } from '@/lib/shortcuts/shortcut-bindings';
import { useChatSidebarShortcuts } from './use-chat-sidebar-shortcuts';

function makeArgs() {
  return {
    enabled: true,
    view: 'projects' as const,
    projects: [],
    conversations: [],
    searchText: '',
    searchResults: null,
    activeId: null,
    setView: vi.fn(),
    onSelect: vi.fn(),
    onNew: vi.fn(),
  };
}

describe('侧栏快捷键（UX-06 可改键）', () => {
  beforeEach(() => {
    window.localStorage.clear();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('默认 Alt+1/Alt+2 切换项目/最近视图，Alt+Shift+N 新建对话', () => {
    const args = makeArgs();
    renderHook(() => useChatSidebarShortcuts(args));
    fireEvent.keyDown(window, { key: '1', code: 'Digit1', altKey: true });
    expect(args.setView).toHaveBeenCalledWith('projects');
    fireEvent.keyDown(window, { key: '2', code: 'Digit2', altKey: true });
    expect(args.setView).toHaveBeenCalledWith('recent');
    fireEvent.keyDown(window, { key: 'N', code: 'KeyN', altKey: true, shiftKey: true });
    expect(args.onNew).toHaveBeenCalledTimes(1);
  });

  it('自定义后旧 Alt+2 失效、新 Alt+R 切换最近视图', () => {
    window.localStorage.setItem(
      SHORTCUT_BINDINGS_STORAGE_KEY,
      JSON.stringify({ sidebarViewRecent: { mod: 'alt', key: 'r', shift: false } }),
    );
    const args = makeArgs();
    renderHook(() => useChatSidebarShortcuts(args));
    fireEvent.keyDown(window, { key: '2', code: 'Digit2', altKey: true });
    expect(args.setView).not.toHaveBeenCalled();
    fireEvent.keyDown(window, { key: 'R', code: 'KeyR', altKey: true });
    expect(args.setView).toHaveBeenCalledWith('recent');
  });
});
