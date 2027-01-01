// @vitest-environment jsdom
import * as React from 'react';
import { describe, expect, it, vi } from 'vitest';
import { screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
} from '@/components/ui/dialog';
import { renderWithProviders } from '@/test/render';
import { useDirtyFormGuard } from './use-dirty-form-guard';

const CONFIRM_NAME = '有未保存的修改';
const BASELINE = '初始值';

/** 最小受控弹窗：直接调用 handleOpenChange(false) 模拟 Radix 的 onOpenChange(false) 路径 */
function Harness({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const [open, setOpen] = React.useState(true);
  const [value, setValue] = React.useState(BASELINE);
  const { isDirty, captureBaseline, handleOpenChange, closeWithoutGuard } = useDirtyFormGuard({
    open,
    value,
    onOpenChange: (next) => {
      setOpen(next);
      onOpenChange(next);
    },
  });

  React.useEffect(() => {
    captureBaseline(BASELINE);
  }, [captureBaseline]);

  return (
    <>
      <Dialog open={open} onOpenChange={handleOpenChange}>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>示例表单</DialogTitle>
          </DialogHeader>
          <input aria-label="字段" value={value} onChange={(e) => setValue(e.target.value)} />
          <span data-testid="dirty">{String(isDirty)}</span>
          <button type="button" onClick={() => handleOpenChange(false)}>
            触发关闭
          </button>
          <button
            type="button"
            onClick={() => {
              handleOpenChange(false);
              handleOpenChange(false);
            }}
          >
            连按两次关闭
          </button>
          <button type="button" onClick={() => closeWithoutGuard()}>
            程序化关闭
          </button>
          <button type="button" onClick={() => captureBaseline(value)}>
            重置基线
          </button>
        </DialogContent>
      </Dialog>
    </>
  );
}

async function findConfirm() {
  return screen.findByRole('dialog', { name: CONFIRM_NAME });
}

describe('useDirtyFormGuard 脏值守卫', () => {
  it('未修改时 handleOpenChange(false) 直接关闭，不弹确认', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<Harness onOpenChange={onOpenChange} />);

    expect(screen.getByTestId('dirty')).toHaveTextContent('false');
    await user.click(screen.getByRole('button', { name: '触发关闭' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull();
  });

  it('有修改时先确认：继续编辑保留值，放弃修改才关闭', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<Harness onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText('字段'), '改');
    expect(screen.getByTestId('dirty')).toHaveTextContent('true');

    await user.click(screen.getByRole('button', { name: '触发关闭' }));
    const confirm = await findConfirm();
    expect(within(confirm).getByText('关闭后，本次修改将不会保存。')).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();

    await user.click(within(confirm).getByRole('button', { name: '继续编辑' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('字段')).toHaveValue(`${BASELINE}改`);
    expect(screen.getByTestId('dirty')).toHaveTextContent('true');

    await user.click(screen.getByRole('button', { name: '触发关闭' }));
    const again = await findConfirm();
    await user.click(within(again).getByRole('button', { name: '放弃修改' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByLabelText('字段')).toBeNull();
  });

  it('确认框默认焦点在「继续编辑」，Enter 不会误丢修改', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<Harness onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText('字段'), '改');
    await user.click(screen.getByRole('button', { name: '触发关闭' }));
    const confirm = await findConfirm();
    const keepEditing = within(confirm).getByRole('button', { name: '继续编辑' });
    expect(keepEditing).toHaveFocus();
    expect(within(confirm).getByRole('button', { name: '放弃修改' })).toHaveClass('bg-destructive');

    await user.keyboard('{Enter}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('字段')).toHaveValue(`${BASELINE}改`);
  });

  it('确认未决期间重复请求关闭只弹一次确认框', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<Harness onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText('字段'), '改');
    await user.click(screen.getByRole('button', { name: '连按两次关闭' }));
    expect(screen.getAllByRole('dialog', { name: CONFIRM_NAME })).toHaveLength(1);
    expect(onOpenChange).not.toHaveBeenCalled();
  });

  it('确认框按 Esc 等同继续编辑：只关确认框，主弹窗与修改保留', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<Harness onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText('字段'), '改');
    await user.click(screen.getByRole('button', { name: '触发关闭' }));
    await findConfirm();
    await user.keyboard('{Escape}');
    await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('字段')).toHaveValue(`${BASELINE}改`);
  });

  it('captureBaseline 对齐新基线后重新视为干净，关闭不再确认', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<Harness onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText('字段'), '改');
    await user.click(screen.getByRole('button', { name: '重置基线' }));
    expect(screen.getByTestId('dirty')).toHaveTextContent('false');
    await user.click(screen.getByRole('button', { name: '触发关闭' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull();
  });

  it('程序化关闭（保存成功）不经过确认', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<Harness onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText('字段'), '改');
    expect(screen.getByTestId('dirty')).toHaveTextContent('true');
    await user.click(screen.getByRole('button', { name: '程序化关闭' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull();
    expect(screen.queryByLabelText('字段')).toBeNull();
  });
});
