// @vitest-environment jsdom
import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { PetChatWindowState, WbfmPetChatWindowBridge } from '@wbfm/shared/pet';
import { renderWithProviders } from '@/test/render';
import { PetChatTitleBar } from './pet-chat-title-bar';

const STATE: PetChatWindowState = {
  version: 2,
  bounds: { x: 0, y: 0, width: 420, height: 640 },
  pinned: false,
  muted: false,
  openOnLaunch: false,
};

function bridge(): WbfmPetChatWindowBridge {
  return {
    open: vi.fn(async () => true),
    close: vi.fn(async () => undefined),
    minimize: vi.fn(),
    focusMain: vi.fn(),
  };
}

function bridgeV65(): WbfmPetChatWindowBridge {
  return {
    ...bridge(),
    getState: vi.fn(async () => STATE),
    setPinned: vi.fn(async (pinned: boolean) => ({ ...STATE, pinned })),
    setMuted: vi.fn(async (muted: boolean) => ({ ...STATE, muted })),
    resetPosition: vi.fn(async () => STATE),
  };
}

describe('v6.4 M1：私聊窗标题栏', () => {
  it('没有 preload 桥时不渲染（普通浏览器回落 ChatHeader）', () => {
    renderWithProviders(<PetChatTitleBar bridge={null} />);
    expect(screen.queryByTestId('pet-chat-title-bar')).toBeNull();
    expect(screen.queryByRole('toolbar')).toBeNull();
  });

  it('三个按钮分别调用最小化/关闭/回工作台', async () => {
    const api = bridge();
    renderWithProviders(<PetChatTitleBar bridge={api} />);
    expect(screen.getByText('和她说')).toBeTruthy();

    await userEvent.click(screen.getByTestId('pet-chat-title-minimize'));
    expect(api.minimize).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByTestId('pet-chat-title-workbench'));
    expect(api.focusMain).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByTestId('pet-chat-title-close'));
    expect(api.close).toHaveBeenCalledTimes(1);
  });

  it('旧桌面端没有状态桥时隐藏置顶/重置按钮', () => {
    renderWithProviders(<PetChatTitleBar bridge={bridge()} />);
    expect(screen.queryByTestId('pet-chat-title-pin')).toBeNull();
    expect(screen.queryByTestId('pet-chat-title-reset')).toBeNull();
    expect(screen.queryByTestId('pet-chat-title-mute')).toBeNull();
  });

  it('v6.5 M3：静音按钮反映状态并在点按时回调', async () => {
    const api = bridgeV65();
    const onToggleMuted = vi.fn();
    const { rerender } = renderWithProviders(
      <PetChatTitleBar bridge={api} muted={false} onToggleMuted={onToggleMuted} />,
    );
    const button = screen.getByTestId('pet-chat-title-mute');
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(button.getAttribute('aria-label')).toBe('静音');

    await userEvent.click(button);
    expect(onToggleMuted).toHaveBeenCalledTimes(1);

    rerender(<PetChatTitleBar bridge={api} muted onToggleMuted={onToggleMuted} />);
    expect(screen.getByTestId('pet-chat-title-mute').getAttribute('aria-pressed')).toBe('true');
    expect(screen.getByTestId('pet-chat-title-mute').getAttribute('aria-label')).toBe('取消静音');
  });
});

describe('v6.5 M2：驻留按钮', () => {
  it('挂载后同步已保存的置顶状态', async () => {
    const api = bridgeV65();
    vi.mocked(api.getState!).mockResolvedValue({ ...STATE, pinned: true });
    renderWithProviders(<PetChatTitleBar bridge={api} />);
    await waitFor(() => {
      expect(screen.getByTestId('pet-chat-title-pin').getAttribute('aria-pressed')).toBe('true');
    });
  });

  it('点置顶调用 setPinned 并采用返回状态；点重置调用 resetPosition', async () => {
    const api = bridgeV65();
    renderWithProviders(<PetChatTitleBar bridge={api} />);

    await userEvent.click(screen.getByTestId('pet-chat-title-pin'));
    expect(api.setPinned).toHaveBeenCalledWith(true);
    expect(screen.getByTestId('pet-chat-title-pin').getAttribute('aria-pressed')).toBe('true');

    await userEvent.click(screen.getByTestId('pet-chat-title-reset'));
    expect(api.resetPosition).toHaveBeenCalledTimes(1);
  });
});
