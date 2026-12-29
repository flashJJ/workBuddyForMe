import { describe, expect, it, vi } from 'vitest';
import { registerObservationIpc } from '../bridge';
import { setup } from './runtime-fixtures';

describe('observation/bridge（v7.67 M2 IPC 白名单通道 + v7.70 sender 校验）', () => {
  it('非法载荷归一为关闭，授权 sender 可调用，注销移除 handler', async () => {
    const { runtime, timers } = setup();
    const mainSender = { id: 'main' };
    const handlers = new Map<
      string,
      (event: { sender: unknown }, ...args: unknown[]) => unknown
    >();
    const ipc = {
      handle: (
        channel: string,
        listener: (event: { sender: unknown }, ...args: unknown[]) => unknown,
      ) => {
        handlers.set(channel, listener);
      },
      removeHandler: vi.fn((channel: string) => { handlers.delete(channel); }),
    };
    const unregister = registerObservationIpc({
      ipc,
      runtime,
      isAllowedSender: (sender) => sender === mainSender,
    });
    const event = { sender: mainSender };
    const configured = await handlers.get('observation:configure')!(event, {
      enabled: true, intervalSec: 120, screenshot: true, cloudVision: false, privacy: false,
    });
    expect(configured).toMatchObject({ active: true });
    expect(timers.delays()).toEqual([120_000]);
    await handlers.get('observation:configure')!(event, 'not-an-object');
    expect(await handlers.get('observation:get-status')!(event)).toMatchObject({ active: false });
    await handlers.get('observation:configure')!(event, { enabled: true, screenshot: true });
    expect(await handlers.get('observation:pause')!(event)).toMatchObject({ paused: true, active: false });
    expect(await handlers.get('observation:resume')!(event)).toMatchObject({ paused: false, active: true });
    expect(await handlers.get('observation:clear')!(event)).toMatchObject({ audits: [] });
    // v7.67 M3：单次观察通道与停止通道
    expect(await handlers.get('observation:observe-once')!(event, {
      enabled: false, screenshot: true, intervalSec: 300,
    })).toMatchObject({ summary: '用户在编辑器写文档' });
    expect(await handlers.get('observation:stop')!(event)).toMatchObject({ observing: false });
    unregister();
    expect(handlers.size).toBe(0);
    expect(ipc.removeHandler).toHaveBeenCalledWith('observation:configure');
  });

  it('v7.70：非白名单 sender 不能改状态或触发单次观察，只返回当前状态/null', async () => {
    const { runtime, timers, capture, analyze } = setup();
    const mainSender = { id: 'main' };
    const handlers = new Map<
      string,
      (event: { sender: unknown }, ...args: unknown[]) => unknown
    >();
    const ipc = {
      handle: (
        channel: string,
        listener: (event: { sender: unknown }, ...args: unknown[]) => unknown,
      ) => {
        handlers.set(channel, listener);
      },
      removeHandler: vi.fn(),
    };
    registerObservationIpc({ ipc, runtime, isAllowedSender: (sender) => sender === mainSender });
    const stranger = { sender: { id: 'isolated-browser' } };
    await handlers.get('observation:configure')!(stranger, { enabled: true, screenshot: true, intervalSec: 60 });
    expect(runtime.getStatus()).toMatchObject({ active: false, paused: false });
    expect(timers.count()).toBe(0);
    expect(await handlers.get('observation:observe-once')!(stranger, {
      enabled: true, screenshot: true, intervalSec: 300,
    })).toBeNull();
    expect(capture).not.toHaveBeenCalled();
    expect(analyze).not.toHaveBeenCalled();
    await handlers.get('observation:pause')!(stranger);
    expect(runtime.getStatus().paused).toBe(false);
    expect(await handlers.get('observation:get-status')!(stranger)).toBeNull();
    expect(await handlers.get('observation:get-status')!({ sender: mainSender })).toMatchObject({ active: false });
  });
});
