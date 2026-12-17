// @vitest-environment jsdom
'use client';

import { describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import { usePetPointerGaze } from '../stage/use-pet-pointer-gaze';
import type { Live2dController } from '@/features/avatar';

function setup(enabled = true, onReenter = vi.fn()) {
  const setGaze = vi.fn();
  const ref = { current: { setGaze } as unknown as Live2dController };
  renderHook(() => usePetPointerGaze({ controllerRef: ref, enabled, onReenter }));
  return { setGaze, onReenter };
}

function move(clientX = 100, clientY = 100): void {
  window.dispatchEvent(new MouseEvent('pointermove', { clientX, clientY }));
}

describe('usePetPointerGaze（v7.71 U2-1 重逢本地触发）', () => {
  it('指针每次从外进入窗口时调用 onReenter，内部移动不重复触发', () => {
    const { onReenter } = setup();
    move();
    move(120, 110);
    expect(onReenter).toHaveBeenCalledOnce();
    document.documentElement.dispatchEvent(new Event('mouseleave'));
    move();
    expect(onReenter).toHaveBeenCalledTimes(2);
  });

  it('门控关闭时仍更新视线但不触发重逢回调', () => {
    const { setGaze, onReenter } = setup(false);
    move(150, 200);
    expect(onReenter).not.toHaveBeenCalled();
    expect(setGaze).toHaveBeenCalled();
  });
});