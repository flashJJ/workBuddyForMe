// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  handler: null as ((event: unknown) => void) | null,
  subscribe: vi.fn(),
  unsubscribe: vi.fn(),
}));

vi.mock('../../pet-bridge', () => ({
  getPetBridge: () => ({
    onWindowAnchorState: (cb: (event: unknown) => void) => {
      mocks.handler = cb;
      mocks.subscribe(cb);
      return () => {
        mocks.unsubscribe();
        if (mocks.handler === cb) mocks.handler = null;
      };
    },
  }),
}));

import { usePetWindowAnchor } from './use-pet-window-anchor';

function anchorEvent(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    status: 'attached', reason: null, edge: 'top',
    contact: { offsetX: 40, offsetY: -480, contactToleranceDip: 8 },
    actualSpeedDip: 0, targetSpeedDip: 0, movementId: 'sit-1-2',
    petWindowGeneration: 1, anchorGeneration: 1, timestamp: 1000,
    ...overrides,
  };
}

describe('usePetWindowAnchor：IPC→renderer 窗口锚点姿态接线（v7.11 TR-4.3）', () => {
  const frames: Array<FrameRequestCallback> = [];
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancel = globalThis.cancelAnimationFrame;

  afterEach(() => {
    frames.length = 0;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancel;
    mocks.handler = null;
    mocks.subscribe.mockClear();
    mocks.unsubscribe.mockClear();
    vi.restoreAllMocks();
  });

  function stubRaf() {
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = vi.fn();
  }
  const step = () => {
    const cb = frames.shift();
    expect(cb).toBeTruthy();
    cb!(0);
  };
  const send = (event: unknown) => {
    expect(mocks.handler).toBeTypeOf('function');
    mocks.handler!(event);
  };

  it('attached 顶框→sit、左右→lean、paused/detached→null；重复事件幂等；旧 anchorGeneration 迟到被拒', () => {
    stubRaf();
    const controller = { setWindowEdgeAnchor: vi.fn() };
    const ref = { current: controller as unknown };
    const { unmount } = renderHook(() => usePetWindowAnchor(ref, 'vrm:builtin:feibi'));
    step();
    expect(controller.setWindowEdgeAnchor).toHaveBeenLastCalledWith(null);

    send(anchorEvent());
    step();
    expect(controller.setWindowEdgeAnchor).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'sit', edge: 'top', anchor: { mode: 'sill', dropRatio: 0.18 },
      anchorGeneration: 1, petWindowGeneration: 1, movementId: 'sit-1-2',
    }));
    const sitCalls = controller.setWindowEdgeAnchor.mock.calls.length;
    // 重复同状态不重复写姿态
    send(anchorEvent({ timestamp: 1001 }));
    step();
    step();
    expect(controller.setWindowEdgeAnchor.mock.calls.length).toBe(sitCalls);

    // paused → 清空（让位站立/其它层）
    send(anchorEvent({ status: 'paused', reason: 'paused', edge: null, contact: null, timestamp: 1100 }));
    step();
    expect(controller.setWindowEdgeAnchor).toHaveBeenLastCalledWith(null);

    // 新锚点 generation=2 左边缘 → 受控侧靠朝右
    send(anchorEvent({
      edge: 'left', contact: { offsetX: -270, offsetY: 0, contactToleranceDip: 8 },
      anchorGeneration: 2, movementId: 'sit-1-3', timestamp: 1200,
    }));
    step();
    expect(controller.setWindowEdgeAnchor).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'lean', edge: 'left', lean: { direction: 'right' }, anchorGeneration: 2,
    }));

    // 迟到的旧 anchorGeneration=1 事件被归约拒绝，不覆盖新侧靠
    const beforeLate = controller.setWindowEdgeAnchor.mock.calls.length;
    send(anchorEvent({ edge: 'top', anchorGeneration: 1, timestamp: 9999 }));
    step();
    expect(controller.setWindowEdgeAnchor.mock.calls.length).toBe(beforeLate);

    // 非法载荷被共享解析拒绝
    send({ status: 'bogus', edge: 'top' });
    send(null);
    step();
    expect(controller.setWindowEdgeAnchor.mock.calls.length).toBe(beforeLate);

    // detached → 清空交还淡出
    send(anchorEvent({
      status: 'detached', reason: 'user-takeover', edge: null, contact: null,
      movementId: null, anchorGeneration: 2, timestamp: 1300,
    }));
    step();
    expect(controller.setWindowEdgeAnchor).toHaveBeenLastCalledWith(null);
    unmount();
  });

  it('活跃状态超时（stale）自动归 idle 并清空姿态', () => {
    stubRaf();
    let now = 1000;
    vi.spyOn(performance, 'now').mockImplementation(() => now);
    const controller = { setWindowEdgeAnchor: vi.fn() };
    const { unmount } = renderHook(() => usePetWindowAnchor({ current: controller }, 'vrm:builtin:feibi'));
    step();
    send(anchorEvent());
    step();
    expect(controller.setWindowEdgeAnchor).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'sit' }));
    now = 1000 + 1501;
    step();
    expect(controller.setWindowEdgeAnchor).toHaveBeenLastCalledWith(null);
    unmount();
  });

  it('modelId 切换/ready=false 期间丢弃旧模型状态，不把旧坐姿套到新模型；卸载清理', () => {
    stubRaf();
    const controller = { setWindowEdgeAnchor: vi.fn() };
    const ref = { current: controller };
    const { rerender, unmount } = renderHook(
      ({ modelId, ready }: { modelId: string; ready: boolean }) => usePetWindowAnchor(ref, modelId, ready),
      { initialProps: { modelId: 'vrm:builtin:feibi', ready: true } },
    );
    step();
    send(anchorEvent());
    step();
    expect(controller.setWindowEdgeAnchor).toHaveBeenLastCalledWith(expect.objectContaining({ kind: 'sit' }));
    controller.setWindowEdgeAnchor.mockClear();

    // 切换模型：清理旧状态并换订阅；新模型未 ready 时到达的旧状态被丢弃
    rerender({ modelId: 'vrm:builtin:xuetuan', ready: false });
    expect(controller.setWindowEdgeAnchor).toHaveBeenLastCalledWith(null);
    expect(mocks.unsubscribe).toHaveBeenCalled();
    step();
    send(anchorEvent({ anchorGeneration: 9, timestamp: 5000 }));
    step();
    controller.setWindowEdgeAnchor.mockClear();
    rerender({ modelId: 'vrm:builtin:xuetuan', ready: true });
    step();
    // 未收到新模型的新鲜事件：保持/回到 null，不会把旧 attached 套到新模型
    expect(controller.setWindowEdgeAnchor.mock.calls.every((call) => call[0] === null)).toBe(true);

    // 新模型的新鲜事件可以正常设置
    send(anchorEvent({ anchorGeneration: 1, petWindowGeneration: 2, timestamp: 6000 }));
    step();
    expect(controller.setWindowEdgeAnchor).toHaveBeenLastCalledWith(expect.objectContaining({
      kind: 'sit', anchorGeneration: 1, petWindowGeneration: 2,
    }));

    unmount();
    expect(controller.setWindowEdgeAnchor).toHaveBeenLastCalledWith(null);
  });

  it('控制器尚未挂载时先缓存最新状态，挂载后补发一次', () => {
    stubRaf();
    const ref: { current: { setWindowEdgeAnchor: ReturnType<typeof vi.fn> } | null } = { current: null };
    const { unmount } = renderHook(() => usePetWindowAnchor(ref, 'vrm:builtin:feibi'));
    send(anchorEvent());
    step();
    const controller = { setWindowEdgeAnchor: vi.fn() };
    ref.current = controller;
    step();
    expect(controller.setWindowEdgeAnchor).toHaveBeenCalledWith(expect.objectContaining({ kind: 'sit' }));
    unmount();
  });
});
