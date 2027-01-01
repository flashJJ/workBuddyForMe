// @vitest-environment jsdom
import * as React from 'react';
import { transferableAbortController } from 'node:util';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { fireEvent, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { http, HttpResponse, setupMsw } from '@wbfm/ai/testing/msw';
import type { Provider } from '@wbfm/shared/types';
import { renderWithProviders } from '@/test/render';
import { ProviderFormDialog } from './provider-form-dialog';

const PROVIDER: Provider = {
  id: 'p1',
  name: 'DeepSeek',
  protocol: 'openai-compatible',
  baseUrl: 'https://api.deepseek.com/v1',
  apiKeyMasked: 'sk-****abcd',
  enabled: true,
  sortOrder: 0,
  createdAt: '2025-01-01T00:00:00.000Z',
  updatedAt: '2025-01-01T00:00:00.000Z',
};

const CONFIRM_NAME = '有未保存的修改';
// jsdom 的 AbortSignal 与 Node/undici 不是同一实现，MSW 拦截会因 instanceof 校验失败
const nodeAbort = transferableAbortController();
vi.stubGlobal('AbortController', nodeAbort.constructor);
vi.stubGlobal('AbortSignal', nodeAbort.signal.constructor);
const server = setupMsw();

/** 受控外壳：真实走 Dialog 的 open/onOpenChange 生命周期，关闭后弹窗才卸载 */
function ControlledDialog({
  onOpenChange,
  provider,
}: {
  onOpenChange: (open: boolean) => void;
  provider?: Provider | null;
}) {
  const [open, setOpen] = React.useState(true);
  return (
    <ProviderFormDialog
      open={open}
      provider={provider}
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

/** 模拟点击遮罩：Radix 对 button=0 的 outside pointerdown 延迟到 click 才触发关闭 */
function clickOverlay() {
  const overlay = document.querySelector('.wbfm-overlay');
  expect(overlay).not.toBeNull();
  fireEvent.pointerDown(overlay as Element, { button: 0 });
  fireEvent.click(overlay as Element);
}

describe('ProviderFormDialog 脏值保护（UX-02）', () => {
  beforeEach(() => {
    server.use(http.all('*/api/*', () => HttpResponse.json({ success: true, data: [] })));
  });

  it('修改后按 Esc 先确认；继续编辑保留弹窗与输入，放弃修改才关闭', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onOpenChange={onOpenChange} />);

    const nameInput = screen.getByLabelText('名称');
    await user.type(nameInput, 'Moonshot');
    expect(nameInput).toHaveValue('Moonshot');

    await user.keyboard('{Escape}');
    const confirm = await findUnsavedConfirm();
    expect(within(confirm).getByText('关闭后，本次修改将不会保存。')).toBeInTheDocument();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('名称')).toHaveValue('Moonshot');

    await user.click(within(confirm).getByRole('button', { name: '继续编辑' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull());
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByLabelText('名称')).toHaveValue('Moonshot');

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

  it('修改后点右上角 X 与点击遮罩都被拦截，确认放弃后才关闭', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onOpenChange={onOpenChange} />);
    await user.type(screen.getByLabelText('名称'), 'Moonshot');

    // 右上角关闭按钮（sr-only 文案「关闭」）
    await user.click(screen.getByRole('button', { name: '关闭' }));
    const byClose = await findUnsavedConfirm();
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(within(byClose).getByRole('button', { name: '继续编辑' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull());
    expect(screen.getByLabelText('名称')).toHaveValue('Moonshot');

    // 点击遮罩
    clickOverlay();
    const byOverlay = await findUnsavedConfirm();
    expect(onOpenChange).not.toHaveBeenCalled();
    await user.click(within(byOverlay).getByRole('button', { name: '放弃修改' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByLabelText('名称')).toBeNull();
  });

  it('编辑态仅打开不修改可直接关闭，不出现确认框', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onOpenChange={onOpenChange} provider={PROVIDER} />);
    expect((await screen.findByPlaceholderText(/sk-\*\*\*\*abcd/)) as HTMLInputElement).toHaveValue(
      '',
    );

    // 打开即按 Esc：基线来自 provider，无修改
    await user.keyboard('{Escape}');
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull();
  });

  it('编辑态输入 API Key 后属于未保存修改，Esc 被拦截且继续编辑保留输入', async () => {
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onOpenChange={onOpenChange} provider={PROVIDER} />);

    const keyInput = await screen.findByPlaceholderText(/sk-\*\*\*\*abcd/);
    await user.type(keyInput, 'sk-new-secret');
    await user.keyboard('{Escape}');
    const confirm = await findUnsavedConfirm();
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.getByPlaceholderText(/sk-\*\*\*\*abcd/)).toHaveValue('sk-new-secret');

    await user.click(within(confirm).getByRole('button', { name: '放弃修改' }));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByPlaceholderText(/sk-\*\*\*\*abcd/)).toBeNull();
  });

  it('保存成功直接关闭，不触发脏值确认', async () => {
    const saved = vi.fn();
    server.use(
      http.post('*/api/providers', async ({ request }) => {
        saved(await request.json());
        return HttpResponse.json({ success: true, data: { id: 'p2' } });
      }),
    );
    const onOpenChange = vi.fn();
    const user = userEvent.setup();
    renderWithProviders(<ControlledDialog onOpenChange={onOpenChange} />);

    await user.type(screen.getByLabelText('名称'), 'Moonshot');
    await user.type(screen.getByLabelText('Base URL'), 'https://api.moonshot.cn/v1');
    await user.click(screen.getByRole('button', { name: '保存' }));

    await waitFor(() => expect(saved).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(onOpenChange).toHaveBeenCalledWith(false));
    expect(screen.queryByRole('dialog', { name: CONFIRM_NAME })).toBeNull();
    expect(screen.queryByLabelText('名称')).toBeNull();
  });
});
