// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render } from '@testing-library/react';
import { SidebarShortcutsHost } from './sidebar-shortcuts-host';

const state = vi.hoisted(() => ({
  pathname: '/settings',
  push: vi.fn(),
  conversations: [] as Array<{
    id: string;
    assistantId: string;
    title: string;
    lastMessageAt: string | null;
    summary: null;
    summaryTurns: number;
    modelId: null;
    createdAt: string;
    updatedAt: string;
    projectId?: string | null;
  }>,
  projects: [] as Array<Record<string, unknown>>,
}));

vi.mock('next/navigation', () => ({
  usePathname: () => state.pathname,
  useRouter: () => ({ push: state.push }),
}));

vi.mock('@/lib/hooks/chat', () => ({
  useConversations: () => ({ data: state.conversations }),
}));

vi.mock('@/features/projects', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@/features/projects')>();
  return { ...actual, useProjects: () => ({ data: state.projects }) };
});

function conversation(id: string, extra: { title?: string; projectId?: string | null } = {}) {
  return {
    id,
    assistantId: 'assistant-1',
    title: extra.title ?? id,
    lastMessageAt: null,
    summary: null as null,
    summaryTurns: 0,
    modelId: null as null,
    createdAt: '2027-01-01T00:00:00.000Z',
    updatedAt: '2027-01-01T00:00:00.000Z',
    projectId: extra.projectId ?? null,
  };
}

describe('侧栏快捷键全局宿主（非对话页）', () => {
  beforeEach(() => {
    window.localStorage.clear();
    state.pathname = '/settings';
    state.push.mockReset();
    state.projects = [];
    state.conversations = [conversation('c1'), conversation('c2'), conversation('c3')];
    window.history.replaceState({}, '', '/settings');
  });

  afterEach(() => {
    cleanup();
    window.localStorage.clear();
  });

  it('Alt+1 / Alt+2 写入视图记忆并跳 /chat；Alt+Shift+N 跳到新对话', () => {
    render(<SidebarShortcutsHost />);
    fireEvent.keyDown(window, { key: '1', altKey: true });
    expect(state.push).toHaveBeenLastCalledWith('/chat');
    expect(window.localStorage.getItem('wbfm.chat.sidebar.view')).toBe('projects');

    fireEvent.keyDown(window, { key: '2', altKey: true });
    expect(state.push).toHaveBeenLastCalledWith('/chat');
    expect(window.localStorage.getItem('wbfm.chat.sidebar.view')).toBe('recent');

    state.push.mockReset();
    fireEvent.keyDown(window, { key: 'N', altKey: true, shiftKey: true });
    expect(state.push).toHaveBeenCalledWith('/chat');
  });

  it('Alt+↓/↑ 打开列表首/尾会话；在活动会话上下文时按环形顺序切换', () => {
    render(<SidebarShortcutsHost />);
    fireEvent.keyDown(window, { key: 'ArrowDown', altKey: true });
    expect(state.push).toHaveBeenLastCalledWith('/chat?conversation=c1');

    state.push.mockReset();
    fireEvent.keyDown(window, { key: 'ArrowUp', altKey: true });
    expect(state.push).toHaveBeenLastCalledWith('/chat?conversation=c3');

    window.history.replaceState({}, '', '/settings?conversation=c2');
    state.push.mockReset();
    fireEvent.keyDown(window, { key: 'ArrowDown', altKey: true });
    expect(state.push).toHaveBeenLastCalledWith('/chat?conversation=c3');
    state.push.mockReset();
    fireEvent.keyDown(window, { key: 'ArrowUp', altKey: true });
    expect(state.push).toHaveBeenLastCalledWith('/chat?conversation=c1');
  });

  it('项目视图顺序生效；输入框聚焦或对话框打开时忽略；对话页交给既有 hook', () => {
    state.projects = [
      { id: 'p1', name: '项目一', pinned: false, archivedAt: null, createdAt: '2027-01-01T00:00:00.000Z', updatedAt: '2027-01-01T00:00:00.000Z' },
    ];
    state.conversations = [
      conversation('c1'),
      conversation('c2', { projectId: 'p1' }),
      conversation('c3'),
    ];
    const view = render(<SidebarShortcutsHost />);
    fireEvent.keyDown(window, { key: 'ArrowDown', altKey: true });
    expect(state.push).toHaveBeenLastCalledWith('/chat?conversation=c2');

    state.push.mockReset();
    const input = document.createElement('input');
    document.body.appendChild(input);
    fireEvent.keyDown(input, { key: 'ArrowDown', altKey: true });
    expect(state.push).not.toHaveBeenCalled();
    input.remove();

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    document.body.appendChild(dialog);
    fireEvent.keyDown(window, { key: 'ArrowDown', altKey: true });
    expect(state.push).not.toHaveBeenCalled();
    dialog.remove();
    view.unmount();

    state.pathname = '/chat';
    render(<SidebarShortcutsHost />);
    fireEvent.keyDown(window, { key: '1', altKey: true });
    fireEvent.keyDown(window, { key: 'ArrowDown', altKey: true });
    expect(state.push).not.toHaveBeenCalled();
    expect(window.localStorage.getItem('wbfm.chat.sidebar.view')).toBeNull();
  });
});
