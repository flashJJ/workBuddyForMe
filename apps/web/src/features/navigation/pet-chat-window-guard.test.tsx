// @vitest-environment jsdom
import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const navigation = vi.hoisted(() => ({ pathname: '/chat', replace: vi.fn(), focusMain: vi.fn(), getState: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ replace: navigation.replace }),
}));

import { PetChatWindowGuard } from './pet-chat-window-guard';

beforeEach(() => {
  navigation.pathname = '/chat';
  navigation.replace.mockClear();
  navigation.focusMain.mockClear();
  navigation.getState.mockReset().mockResolvedValue({ pinned: false });
  window.wbfm = {
    petChatWindow: {
      open: vi.fn(), close: vi.fn(), minimize: vi.fn(),
      focusMain: navigation.focusMain, getState: navigation.getState,
    },
  };
});

describe('PetChatWindowGuard', () => {
  it('主窗 getState=null 时不拦截工作台路由', async () => {
    navigation.getState.mockResolvedValue(null);
    navigation.pathname = '/meetings';
    render(<PetChatWindowGuard />);
    await waitFor(() => expect(navigation.getState).toHaveBeenCalled());
    expect(navigation.focusMain).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('私聊窗客户端跳到 /meetings 时转交主窗并恢复 /chat', async () => {
    navigation.pathname = '/meetings';
    window.history.replaceState({}, '', '/meetings?active=1#recent');
    render(<PetChatWindowGuard />);
    await waitFor(() => expect(navigation.focusMain).toHaveBeenCalledWith('/meetings?active=1#recent'));
    expect(navigation.replace).toHaveBeenCalledWith('/chat?pet=1&host=pet-window');
  });

  it('私聊窗停留在 /chat 时不触发跳转', async () => {
    render(<PetChatWindowGuard />);
    await waitFor(() => expect(navigation.getState).toHaveBeenCalled());
    expect(navigation.focusMain).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
  });
});
