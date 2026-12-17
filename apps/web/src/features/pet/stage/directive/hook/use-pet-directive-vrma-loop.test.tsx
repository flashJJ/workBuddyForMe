// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, fakeBridge, flush, setup } from '../directive-test-fixtures';

describe('U3-3 completed vrma loop cancellation', () => {
  afterEach(() => vi.useRealTimers());
  it('订阅 effect 完成后上报 directive ready', () => {
    const bridge = fakeBridge();
    const reportReady = vi.fn();
    bridge.bridge.reportDirectiveReady = reportReady;
    const harness = setup(bridge.bridge);
    expect(reportReady).toHaveBeenCalledTimes(1);
    harness.unmount();
  });

  it('ready=false 时订阅已挂但不上报；设置/控制器就绪后仅上报一次并投递首条指令', async () => {
    const bridge = fakeBridge();
    const reportReady = vi.fn();
    bridge.bridge.reportDirectiveReady = reportReady;
    const harness = setup(bridge.bridge, { ready: false });
    expect(reportReady).not.toHaveBeenCalled();
    harness.options.ready = true;
    await act(async () => {
      harness.rerender();
      await flush();
    });
    expect(reportReady).toHaveBeenCalledTimes(1);
    harness.rerender();
    expect(reportReady).toHaveBeenCalledTimes(1);
    bridge.emit({
      requestId: 'wire-cold-ready',
      rootRequestId: 'root-cold-ready',
      command: { kind: 'say', text: '冷启动首指令' },
    });
    await flush();
    expect(bridge.report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'wire-cold-ready', status: 'completed', ok: true,
    }));
    harness.unmount();
  });

  it('回执 completed 后按 wire ID 取消仍精确停止 requestKey；重复取消不重复调用', async () => {
    const bridge = fakeBridge();
    const harness = setup(bridge.bridge);
    const playVrmaDirective = vi.fn(async (
      _id: string, _requestKey: string, _options?: unknown,
    ) => ({ ok: true as const }));
    const stopVrmaDirective = vi.fn(() => true);
    Object.assign(harness.controllerRef.current, { playVrmaDirective, stopVrmaDirective });

    bridge.emit({
      requestId: 'wire-loop',
      rootRequestId: 'root-loop',
      command: { kind: 'motion', id: 'vrma:wave', loop: true },
    });
    await flush();
    expect(playVrmaDirective).toHaveBeenCalledTimes(1);
    const requestKey = playVrmaDirective.mock.calls[0]![1] as string;
    expect(bridge.report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'wire-loop', status: 'completed', ok: true,
    }));

    bridge.emitCancel('wire-loop');
    expect(stopVrmaDirective).toHaveBeenCalledWith(requestKey);
    bridge.emitCancel('wire-loop');
    expect(stopVrmaDirective).toHaveBeenCalledTimes(1);
    harness.unmount();
  });

  it('controller 尚未挂载时短暂等待；挂载后首条 VRMA 正常执行', async () => {
    const bridge = fakeBridge();
    const harness = setup(bridge.bridge);
    const controller = harness.controllerRef.current;
    const playVrmaDirective = vi.fn(async () => ({ ok: true as const }));
    Object.assign(controller, { playVrmaDirective });
    (harness.controllerRef as { current: unknown }).current = null;

    bridge.emit({
      requestId: 'wire-late-controller',
      rootRequestId: 'root-late-controller',
      command: { kind: 'motion', id: 'vrma:wave', loop: true },
    });
    await new Promise((resolve) => setTimeout(resolve, 120));
    harness.controllerRef.current = controller;

    await vi.waitFor(() => expect(playVrmaDirective).toHaveBeenCalledTimes(1));
    expect(bridge.report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'wire-late-controller', status: 'completed', ok: true,
    }));
    harness.unmount();
  });

  it('等待 controller 期间收到取消：不播放，回执 aborted', async () => {
    const bridge = fakeBridge();
    const harness = setup(bridge.bridge);
    const controller = harness.controllerRef.current;
    const playVrmaDirective = vi.fn(async () => ({ ok: true as const }));
    Object.assign(controller, { playVrmaDirective });
    (harness.controllerRef as { current: unknown }).current = null;

    bridge.emit({
      requestId: 'wire-cancel-before-controller',
      rootRequestId: 'root-cancel-before-controller',
      command: { kind: 'motion', id: 'vrma:wave', loop: true },
    });
    bridge.emitCancel('wire-cancel-before-controller');
    await flush();
    harness.controllerRef.current = controller;
    await new Promise((resolve) => setTimeout(resolve, 100));

    expect(playVrmaDirective).not.toHaveBeenCalled();
    expect(bridge.report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'wire-cancel-before-controller', status: 'aborted', ok: false,
    }));
    harness.unmount();
  });

  it('sequence 完成后保留 loop key；取消只停 VRMA，不重清已完成的 pose/line/move', async () => {
    vi.useFakeTimers();
    const bridge = fakeBridge();
    const harness = setup(bridge.bridge);
    const playVrmaDirective = vi.fn(async (
      _id: string, _requestKey: string, _options?: unknown,
    ) => ({ ok: true as const }));
    const stopVrmaDirective = vi.fn(() => true);
    const clearPose = vi.fn();
    const stopStageMove = vi.fn();
    Object.assign(harness.controllerRef.current, {
      playVrmaDirective, stopVrmaDirective, clearPose, stopStageMove,
    });

    bridge.emit({
      requestId: 'wire-seq',
      rootRequestId: 'root-seq',
      command: {
        kind: 'sequence',
        totalMs: 3_000,
        items: [
          { atMs: 0, directive: { kind: 'motion', id: 'vrma:wave', loop: true } },
          { atMs: 1_000, directive: { kind: 'pose', id: 'pose.bow', holdMs: 100 } },
        ],
      },
    });
    await flush();
    await vi.advanceTimersByTimeAsync(3_100);
    await flush();
    expect(bridge.report).toHaveBeenCalledWith(expect.objectContaining({
      requestId: 'wire-seq', status: 'completed', ok: true,
    }));
    const key = playVrmaDirective.mock.calls[0]![1] as string;
    bridge.emitCancel('wire-seq');
    expect(stopVrmaDirective).toHaveBeenCalledWith(key);
    expect(clearPose).not.toHaveBeenCalled();
    expect(stopStageMove).not.toHaveBeenCalled();
    expect(harness.showLine).not.toHaveBeenCalled();
    harness.unmount();
  });
});
