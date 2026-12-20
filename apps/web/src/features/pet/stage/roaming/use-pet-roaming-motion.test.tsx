// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

const mocks = vi.hoisted(() => ({
  reportRoamingBlocked: vi.fn(),
  onRoamingMotion: vi.fn(() => () => undefined),
}));

vi.mock('../../pet-bridge', () => ({
  getPetBridge: () => ({
    reportRoamingBlocked: mocks.reportRoamingBlocked,
    onRoamingMotion: mocks.onRoamingMotion,
  }),
}));

import { usePetRoamingMotion } from './use-pet-roaming-motion';

describe('usePetRoamingMotion 步态让位上报（v7.10 修复：避免窗口空走）', () => {
  const frames: Array<FrameRequestCallback> = [];
  const originalRaf = globalThis.requestAnimationFrame;
  const originalCancel = globalThis.cancelAnimationFrame;

  afterEach(() => {
    mocks.reportRoamingBlocked.mockClear();
    frames.length = 0;
    globalThis.requestAnimationFrame = originalRaf;
    globalThis.cancelAnimationFrame = originalCancel;
  });

  it('blocked 变化才上报 true/false，卸载时复位；持续 blocked 不重复发送', () => {
    globalThis.requestAnimationFrame = ((cb: FrameRequestCallback) => {
      frames.push(cb);
      return frames.length;
    }) as typeof requestAnimationFrame;
    globalThis.cancelAnimationFrame = vi.fn();
    const controller = {
      setRoamingMotion: vi.fn(),
      roamingDebug: { blocked: false },
    };
    const controllerRef = { current: controller };
    const { unmount } = renderHook(() => usePetRoamingMotion(controllerRef, 'vrm:builtin:feibi'));
    const step = () => {
      const cb = frames.shift();
      expect(cb).toBeTruthy();
      cb!(0);
    };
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
});
