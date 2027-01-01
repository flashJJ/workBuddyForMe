// @vitest-environment jsdom
import * as React from 'react';
import { transferableAbortController } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import { renderWithProviders } from '@/test/render';
import { AssistantFormDialog } from '../assistant-form-dialog';

const CONFIRM_NAME = '有未保存的修改';
// jsdom 的 AbortSignal 与 Node/undici 不是同一实现，MSW 拦截会因 instanceof 校验失败
const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);
const server = setupMsw();

function ControlledDialog({ onOpenChange }: { onOpenChange: (open: boolean) => void }) {
  const [open, setOpen] = React.useState(true);
  return (
    <AssistantFormDialog
      open={open}
      onOpenChange={(next) => {
        setOpen(next);
        onOpenChange(next);
      }}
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

describe('AssistantFormDialog 脏值保护（UX-02）', () => {
  beforeEach(() => {
    server.use(http.all('*/api/*', () => HttpResponse.json({ success: true, data: [] })));
  });

  it('修改名称后按 Esc 先确认；继续编辑保留长表单输入，放弃修改才关闭', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText('名称'), '代码评审员');
    await user.keyboard('{Escape}');
    const confirm = await findUnsavedConfirm();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('名称')).toHaveValue('代码评审员');

    await user.click(within(confirm).getByRole('button', { name: '继续编辑' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('名称')).toHaveValue('代码评审员');

    await user.keyboard('{Escape}');
    const again = await findUnsavedConfirm();
    await user.click(within(again).getByRole('button', { name: '放弃修改' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByLabelText('名称')).toBeNull();
  });

  it('未修改时 Esc 直接关闭，不出现确认框', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onOpenChange={onOpenChange} />);

    await user.keyboard('{Escape}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull();
  });

  it('切换开关/点 X/点遮罩/点取消都走同一守卫；取消确认保留弹窗与输入', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onOpenChange={onOpenChange} />);

    // 布尔开关也是表单值：取消勾选长期记忆即视为有修改
    await user.click(screen.getByTestId('assistant-memory-enabled'));
    expect(screen.getByTestId('assistant-memory-enabled')).not.toBeChecked();

    // 底部「取消」按钮
    await user.click(screen.getByRole('button', { name: '取消' }));
    const byCancel = await findUnsavedConfirm();
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(within(byCancel).getByRole('button', { name: '继续编辑' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull());
    expect(screen.getByTestId('assistant-memory-enabled')).not.toBeChecked();

    // 右上角 X
    await user.click(screen.getByRole('button', { name: '关闭' }));
    const byClose = await findUnsavedConfirm();
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(within(byClose).getByRole('button', { name: '继续编辑' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull());

    // 点击遮罩后确认放弃
    clickOverlay();
    const byOverlay = await findUnsavedConfirm();
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(within(byOverlay).getByRole('button', { name: '放弃修改' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByLabelText('名称')).toBeNull();
  });

  it('改回原值后不再视为脏，Esc 可直接关闭', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onOpenChange={onOpenChange} />);

    const nameInput = screen.getByLabelText('名称');
    await user.type(nameInput, 'x');
    await user.clear(nameInput);
    await user.keyboard('{Escape}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull();
  });

  it('保存成功直接关闭，不触发脏值确认', async () => {
    const saved = vi.fn();
    server.use(
      http.post('*/api/assistants', async ({ request }) => {
        saved(await request.json());
        return HttpResponse.json({ success: true, data: { id: 'a9' } });
      }),
    );
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText('名称'), '代码评审员');
    await user.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull();
    expect(screen.queryByLabelText('名称')).toBeNull();
  });
});
