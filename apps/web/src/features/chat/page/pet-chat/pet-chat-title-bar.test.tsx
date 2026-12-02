// @vitest-environment jsdom
import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WbfmPetChatWindowBridge } from '@wbfm/shared/pet';
import { PetChatTitleBar } from './pet-chat-title-bar';

function bridge(): WbfmPetChatWindowBridge {
  return {
    open: vi.fn(async () => true),
    close: vi.fn(async () => undefined),
    minimize: vi.fn(),
    focusMain: vi.fn(),
  };
}

describe('v6.4 M1：私聊窗标题栏', () => {
  it('没有 preload 桥时不渲染（普通浏览器回落 ChatHeader）', () => {
    const { container } = render(<PetChatTitleBar bridge={null} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('三个按钮分别调用最小化/关闭/回工作台', async () => {
    const api = bridge();
    render(<PetChatTitleBar bridge={api} />);
    expect(screen.getByText('和她说')).toBeTruthy();

    await userEvent.click(screen.getByTestId('pet-chat-title-minimize'));
    expect(api.minimize).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByTestId('pet-chat-title-workbench'));
    expect(api.focusMain).toHaveBeenCalledTimes(1);

    await userEvent.click(screen.getByTestId('pet-chat-title-close'));
    expect(api.close).toHaveBeenCalledTimes(1);
  });
});
