import { describe, expect, it, vi } from 'vitest';
import { registerDialogIpc } from './dialog-ipc';

const MAIN = { id: 'main' };

describe('v2.11 桌面目录选择 IPC', () => {
  it('注册单通道并回传 picker 结果', async () => {
    const handlers = new Map<string, (event: { sender: unknown }) => Promise<string | null>>();
    const ipc = {
      handle: vi.fn((channel: string, listener: (event: { sender: unknown }) => Promise<string | null>) => {
        handlers.set(channel, listener);
      }),
    };
    registerDialogIpc(ipc, { fromMain: (sender) => sender === MAIN, picker: async () => 'C:\\work' });
    expect(ipc.handle).toHaveBeenCalledTimes(1);
    expect(ipc.handle).toHaveBeenCalledWith('dialog:pick-directory', expect.any(Function));
    await expect(handlers.get('dialog:pick-directory')!({ sender: MAIN })).resolves.toBe('C:\\work');
  });

  it('取消返回 null', async () => {
    const handlers = new Map<string, (event: { sender: unknown }) => Promise<string | null>>();
    const ipc = {
      handle: (channel: string, listener: (event: { sender: unknown }) => Promise<string | null>) => {
        handlers.set(channel, listener);
      },
    };
    registerDialogIpc(ipc, { fromMain: (sender) => sender === MAIN, picker: async () => null });
    await expect(handlers.get('dialog:pick-directory')!({ sender: MAIN })).resolves.toBeNull();
  });

  it('v7.70：非主窗 sender 直接返回 null 且不调用 picker', async () => {
    const handlers = new Map<string, (event: { sender: unknown }) => Promise<string | null>>();
    const ipc = {
      handle: (channel: string, listener: (event: { sender: unknown }) => Promise<string | null>) => {
        handlers.set(channel, listener);
      },
    };
    const picker = vi.fn(async () => 'C:\\secret');
    registerDialogIpc(ipc, { fromMain: (sender) => sender === MAIN, picker });
    await expect(handlers.get('dialog:pick-directory')!({ sender: { id: 'other' } })).resolves.toBeNull();
    expect(picker).not.toHaveBeenCalled();
  });
});
