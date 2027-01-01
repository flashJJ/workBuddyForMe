// @vitest-environment jsdom
import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { WorkflowCreateInput } from '@wbfm/shared/schemas';
import { renderWithProviders } from '@/test/render';
import { FlowFormDialog } from './flow-form-dialog';

const CONFIRM_NAME = '有未保存的修改';

const EXISTING: Partial<WorkflowCreateInput> = { name: '日报汇总', description: '每日汇总' };

/** 受控外壳：真实走 Dialog 生命周期；closeOnSubmit 模拟 flows-list-page 在保存成功后关闭 */
function ControlledDialog({
  onClose,
  onSubmit,
  closeOnSubmit = false,
  initial,
}: {
  onClose: (open: boolean) => void;
  onSubmit?: (body: WorkflowCreateInput) => void;
  closeOnSubmit?: boolean;
  initial?: Partial<WorkflowCreateInput>;
}) {
  const [open, setOpen] = React.useState(true);
  const handleClose = () => {
    setOpen(false);
    onClose(false);
  };
  return (
    <FlowFormDialog
      open={open}
      title="新建工作流"
      initial={initial}
      onSubmit={(body) => {
        onSubmit?.(body);
        if (closeOnSubmit) handleClose();
      }}
      onClose={handleClose}
    />
  );
}

async function findUnsavedConfirm() {
  return screen.findByRole('dialog', { name: CONFIRM_NAME });
}

function clickOverlay() {
  const overlay = document.querySelector('.wbfm-overlay');
  expect(overlay).not.toBeNull();
  fireEvent.pointerDown(overlay as Element, { button: 0 });
  fireEvent.click(overlay as Element);
}

describe('FlowFormDialog 脏值保护（UX-02）', () => {
  it('修改名称/描述后按 Esc 先确认；继续编辑保留输入，放弃修改才关闭', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onClose={onClose} />);

    await user.type(screen.getByLabelText('名称'), '新流程');
    await user.type(screen.getByLabelText(/描述/), '说明文字');
    await user.keyboard('{Escape}');
    const confirm = await findUnsavedConfirm();
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText('名称')).toHaveValue('新流程');

    await user.click(within(confirm).getByRole('button', { name: '继续编辑' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull());
    expect(onClose).not.toHaveBeenCalled();
    expect(screen.getByLabelText('名称')).toHaveValue('新流程');
    expect(screen.getByLabelText(/描述/)).toHaveValue('说明文字');

    await user.keyboard('{Escape}');
    const again = await findUnsavedConfirm();
    await user.click(within(again).getByRole('button', { name: '放弃修改' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(false));
    expect(screen.queryByLabelText('名称')).toBeNull();
  });

  it('未修改时 Esc 直接关闭；编辑态以 initial 为基线不误报脏', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onClose={onClose} initial={EXISTING} />);

    expect(screen.getByLabelText('名称')).toHaveValue('日报汇总');
    await user.keyboard('{Escape}');
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull();
  });

  it('修改后点 X / 点遮罩被拦截，取消确认保留弹窗', async () => {
    const onClose = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onClose={onClose} />);
    await user.type(screen.getByLabelText('名称'), '新流程');

    await user.click(screen.getByRole('button', { name: '关闭' }));
    const byClose = await findUnsavedConfirm();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(within(byClose).getByRole('button', { name: '继续编辑' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull());
    expect(screen.getByLabelText('名称')).toHaveValue('新流程');

    clickOverlay();
    const byOverlay = await findUnsavedConfirm();
    expect(onClose).not.toHaveBeenCalled();
    await user.click(within(byOverlay).getByRole('button', { name: '放弃修改' }));
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(false));
    expect(screen.queryByLabelText('名称')).toBeNull();
  });

  it('父级在提交成功后关闭弹窗：不触发脏值确认', async () => {
    const onClose = vi.fn();
    const onSubmit = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(
      <ControlledDialog onClose={onClose} onSubmit={onSubmit} closeOnSubmit />,
    );

    await user.type(screen.getByLabelText('名称'), '新流程');
    await user.click(screen.getByRole('button', { name: '保存' }));

    expect(onSubmit).toHaveBeenCalledWith({ name: '新流程', description: '' });
    await waitFor(() => expect(onClose).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull();
    expect(screen.queryByLabelText('名称')).toBeNull();
  });
});
