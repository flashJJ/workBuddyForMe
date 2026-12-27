import { describe, expect, it, vi } from 'vitest';
import { registerObservationIpc } from '../bridge';
import { setup } from './runtime-fixtures';

describe('observation/bridge（v7.67 M2 IPC 白名单五通道）', () => {
  it('非法载荷归一为关闭，注销移除 handler', async () => {
    const { runtime, timers } = setup();
    const handlers = new Map<string, (event: unknown, ...args: unknown[]) => unknown>();
    const ipc = {
      handle: (channel: string, listener: (event: unknown, ...args: unknown[]) => unknown) => {
        handlers.set(channel, listener);
      },
      removeHandler: vi.fn((channel: string) => { handlers.delete(channel); }),
    };
    const unregister = registerObservationIpc({ ipc, runtime });
    const configured = await handlers.get('observation:configure')!(null, {
      enabled: true, intervalSec: 120, screenshot: true, cloudVision: false, privacy: false,
    });
    expect(configured).toMatchObject({ active: true });
    expect(timers.delays()).toEqual([120_000]);
    await handlers.get('observation:configure')!(null, 'not-an-object');
    expect(await handlers.get('observation:get-status')!(null)).toMatchObject({ active: false });
    await handlers.get('observation:configure')!(null, { enabled: true, screenshot: true });
    expect(await handlers.get('observation:pause')!(null)).toMatchObject({ paused: true, active: false });
    expect(await handlers.get('observation:resume')!(null)).toMatchObject({ paused: false, active: true });
    expect(await handlers.get('observation:clear')!(null)).toMatchObject({ audits: [] });
    // v7.67 M3：单次观察通道与停止通道
    expect(await handlers.get('observation:observe-once')!(null, {
      enabled: false, screenshot: true, intervalSec: 300,
    })).toMatchObject({ summary: '用户在编辑器写文档' });
    expect(await handlers.get('observation:stop')!(null)).toMatchObject({ observing: false });
    unregister();
    expect(handlers.size).toBe(0);
    expect(ipc.removeHandler).toHaveBeenCalledWith('observation:configure');
  });
});
