// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fakeBridge, flush, setup } from '../directive-test-fixtures';

describe('U3-3 completed vrma loop cancellation', () => {
  afterEach(() => vi.useRealTimers());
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
