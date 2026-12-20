// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  reportRoamingBlocked: vi.fn(),
  reportRoamingReady: vi.fn(),
  onRoamingMotion: vi.fn(() => () => undefined),
}));

vi.mock('../../pet-bridge', () => ({
  getPetBridge: () => ({
    reportRoamingBlocked: mocks.reportRoamingBlocked,
    reportRoamingReady: mocks.reportRoamingReady,
    onRoamingMotion: mocks.onRoamingMotion,
  }),
}));

import { usePetRoamingMotion } from './use-pet-roaming-motion';

describe('usePetRoamingMotion 步态让位与加载就绪上报（v7.10 修复）', () => {
  const frames: Array<FrameRequestCallback> = [];
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancel = globalThis.cancelAnimationFrame;

  afterEach(() => {
    mocks.reportRoamingBlocked.mockClear();
    mocks.reportRoamingReady.mockClear();
    frames.length = 0;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancel;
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

  it('blocked 变化才上报 true/false，卸载时复位；持续 blocked 不重复发送', () => {
    stubRaf();
    const controller = { setRoamingMotion: vi.fn(), roamingDebug: { blocked: false } };
    const controllerRef = { current: controller };
    const { unmount } = renderHook(() => usePetRoamingMotion(controllerRef, 'vrm:builtin:feibi'));
    step();
    expect(mocks.reportRoamingBlocked).toHaveBeenLastCalledWith(false);
    controller.roamingDebug.blocked = true;
    step();
    expect(mocks.reportRoamingBlocked).toHaveBeenLastCalledWith(true);
    expect(mocks.reportRoamingBlocked).toHaveBeenCalledTimes(2);
    step();
    expect(mocks.reportRoamingBlocked).toHaveBeenCalledTimes(2);
    controller.roamingDebug.blocked = false;
    step();
    expect(mocks.reportRoamingBlocked).toHaveBeenLastCalledWith(false);
    controller.roamingDebug.blocked = true;
    step();
    expect(mocks.reportRoamingBlocked).toHaveBeenLastCalledWith(true);
    unmount();
    expect(mocks.reportRoamingBlocked).toHaveBeenLastCalledWith(false);
  });

  it('ready=false 上报未就绪且清空 motion、不驱动步态；ready 后恢复上报 blocked', () => {
    stubRaf();
    const controller = { setRoamingMotion: vi.fn(), roamingDebug: { blocked: false } };
    const controllerRef = { current: controller };
    const { rerender, unmount } = renderHook(
      ({ ready }: { ready: boolean }) => usePetRoamingMotion(controllerRef, 'vrm:builtin:feibi', ready),
      { initialProps: { ready: false } },
    );
    expect(mocks.reportRoamingReady).toHaveBeenLastCalledWith(false);
    step();
    expect(controller.setRoamingMotion).toHaveBeenCalledWith(null);
    expect(mocks.reportRoamingBlocked).not.toHaveBeenCalled();
    rerender({ ready: true });
    expect(mocks.reportRoamingReady).toHaveBeenLastCalledWith(true);
    step();
    expect(mocks.reportRoamingBlocked).toHaveBeenLastCalledWith(false);
    unmount();
    expect(mocks.reportRoamingReady).toHaveBeenLastCalledWith(false);
  });
});
