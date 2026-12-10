// @vitest-environment jsdom
import { render, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';

const navigation = vi.hoisted(() => ({ pathname: '/chat', replace: vi.fn(), focusMain: vi.fn(), getRole: vi.fn(), getRoleSync: vi.fn() }));
vi.mock('next/navigation', () => ({
  usePathname: () => navigation.pathname,
  useRouter: () => ({ replace: navigation.replace }),
}));

import { PetChatWindowGuard, useAppWindowRole } from './pet-chat-window-guard';

beforeEach(() => {
  navigation.pathname = '/chat';
  navigation.replace.mockClear();
  navigation.focusMain.mockClear();
  navigation.getRole.mockReset().mockResolvedValue(null);
  navigation.getRoleSync.mockReset().mockReturnValue(null);
  window.wbfm = {
    appWindow: { getRole: navigation.getRole, getRoleSync: navigation.getRoleSync },
    petChatWindow: {
      open: vi.fn(), close: vi.fn(), minimize: vi.fn(),
      focusMain: navigation.focusMain, getState: vi.fn(),
    },
  };
});

describe('PetChatWindowGuard', () => {
  it('主窗 getRole=null 时不拦截工作台路由', async () => {
    navigation.getRole.mockResolvedValue('main');
    navigation.pathname = '/meetings';
    render(<PetChatWindowGuard />);
    await waitFor(() => expect(navigation.getRole).toHaveBeenCalled());
    expect(navigation.focusMain).not.toHaveBeenCalled();
    expect(navigation.replace).not.toHaveBeenCalled();
  });

  it('同步识别私聊窗；越界路径转交主窗并恢复 /chat', async () => {
    navigation.getRoleSync.mockReturnValue('pet-chat');
    navigation.pathname = '/meetings';
    window.history.replaceState({}, '', '/meetings?active=1#recent');
    render(<PetChatWindowGuard />);
    await waitFor(() => expect(navigation.focusMain).toHaveBeenCalledWith('/meetings?active=1#recent'));
    expect(navigation.replace).toHaveBeenCalledWith('/chat?pet=1&host=pet-window');
    expect(navigation.getRole).not.toHaveBeenCalled();
  });

  it('裸 /chat 补齐私聊模式参数，避免渲染完整工作台', async () => {
    navigation.getRoleSync.mockReturnValue('pet-chat');
    navigation.pathname = '/chat';
    window.history.replaceState({}, '', '/chat');
    render(<PetChatWindowGuard />);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/chat?pet=1&host=pet-window'));
    expect(navigation.focusMain).not.toHaveBeenCalled();
  });

  it('宠物本体误入工作台时回 /pet，不转交主窗', async () => {
    navigation.getRoleSync.mockReturnValue('pet');
    navigation.pathname = '/meetings';
    render(<PetChatWindowGuard />);
    await waitFor(() => expect(navigation.replace).toHaveBeenCalledWith('/pet'));
    expect(navigation.focusMain).not.toHaveBeenCalled();
  });

  it('useAppWindowRole 优先使用同步角色', () => {
    navigation.getRoleSync.mockReturnValue('pet-chat');
    function Probe() { return <span data-testid="role">{useAppWindowRole() ?? 'none'}</span>; }
    const view = render(<Probe />);
    expect(view.getByTestId('role').textContent).toBe('pet-chat');
  });
});
