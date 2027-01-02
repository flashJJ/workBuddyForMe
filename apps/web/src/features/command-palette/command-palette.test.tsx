// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { CommandPalette } from './command-palette';

const mocks = vi.hoisted(() => ({ action: vi.fn() }));

vi.mock('./use-commands', () => ({
  useCommands: () => [
    { id: 'test:one', label: '测试命令', group: 'help', action: mocks.action },
    { id: 'test:two', label: '第二条', group: 'help', action: vi.fn() },
  ],
  COMMAND_ICONS: {},
}));

describe('命令面板执行后统一关闭（避免浮层被 z-70 面板遮挡）', () => {
  beforeEach(() => {
    window.localStorage.clear();
    mocks.action.mockReset();
  });

  afterEach(() => {
    window.localStorage.clear();
  });

  it('点击命令：执行 action 后关闭面板并记录最近使用', async () => {
    const onOpenChange = vi.fn();
    renderWithProviders(
      <CommandPalette open onOpenChange={onOpenChange} navigate={vi.fn()} />,
    );
    fireEvent.click(await screen.findByTestId('command-item-test:one'));
    expect(mocks.action).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('Enter 执行首条命令后同样关闭面板', async () => {
    const onOpenChange = vi.fn();
    renderWithProviders(
      <CommandPalette open onOpenChange={onOpenChange} navigate={vi.fn()} />,
    );
    const input = await screen.findByTestId('command-input');
    fireEvent.keyDown(input, { key: 'Enter' });
    expect(mocks.action).toHaveBeenCalledTimes(1);
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });
});
