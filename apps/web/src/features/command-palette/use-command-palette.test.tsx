// @vitest-environment jsdom
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { CommandPaletteHost } from './use-command-palette';

vi.mock('next/navigation', () => ({ useRouter: () => ({ push: () => undefined }) }));
vi.mock('./command-palette', () => ({
  CommandPalette: ({ open }: { open: boolean }) => (
    <div data-testid="command-palette-stub" data-open={String(open)} />
  ),
}));

describe('命令面板窗口内快捷键（UX-06）', () => {
  beforeEach(() => {
    window.localStorage.setItem('wbfm.commandPalette.hinted', '1');
  });

  it('窗口聚焦时 Ctrl+K / Cmd+K 切换面板开关；无修饰键不触发', () => {
    renderWithProviders(<CommandPaletteHost />);
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'false');
    fireEvent.keyDown(window, { key: 'k', ctrlKey: true });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'true');
    fireEvent.keyDown(window, { key: 'k', metaKey: true });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'false');
    fireEvent.keyDown(window, { key: 'k' });
    expect(screen.getByTestId('command-palette-stub')).toHaveAttribute('data-open', 'false');
  });
});
