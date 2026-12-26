// @vitest-environment jsdom
import { describe, expect, it, vi, beforeEach } from 'vitest';
import { fireEvent, screen, waitFor } from '@testing-library/react';
import { renderWithProviders } from '@/test/render';
import { ToolConfirmDialog } from '../tool-confirm-dialog';

const beginMock = vi.fn();
const acceptMock = vi.fn();
const cancelMock = vi.fn();

vi.mock('./gesture-binding', () => ({
  createGestureBinding: () => ({ begin: beginMock, accept: acceptMock, cancel: cancelMock }),
  readGestureSelection: () => '',
}));

describe('ToolConfirmDialog v7.38 手势绑定接线', () => {
  const baseProps = {
    open: true,
    tool: 'mouse_click',
    permission: 'danger' as const,
    argsSummary: '{}',
    submitting: false,
    taskScopeAvailable: true,
    onOpenChange: () => undefined,
  };

  beforeEach(() => {
    beginMock.mockClear();
    acceptMock.mockReset();
    cancelMock.mockClear();
  });

  it('pointerdown 记录起手，click 经绑定接受后才提交，拒绝时忽略', async () => {
    const onSubmit = vi.fn(async () => true);
    renderWithProviders(<ToolConfirmDialog {...baseProps} onSubmit={onSubmit} />);
    const allow = screen.getByRole('button', { name: '本次允许' });

    // jsdom 无 PointerEvent：用 MouseEvent 携带 button/detail 模拟 pointerdown/click 形态
    fireEvent(allow, new MouseEvent('pointerdown', { bubbles: true, cancelable: true, button: 0, detail: 1 }));
    expect(beginMock).toHaveBeenCalledWith(
      expect.objectContaining({ isTrusted: false, button: 0, selection: '' }),
    );

    acceptMock.mockReturnValueOnce(false);
    fireEvent(allow, new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 0 }));
    expect(acceptMock).toHaveBeenCalledWith(
      expect.objectContaining({ isTrusted: false, button: 0, detail: 0, selection: '' }),
    );
    expect(onSubmit).not.toHaveBeenCalled();

    acceptMock.mockReturnValueOnce(true);
    fireEvent(allow, new MouseEvent('click', { bubbles: true, cancelable: true, button: 0, detail: 1 }));
    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith('allow'));
  });
});
