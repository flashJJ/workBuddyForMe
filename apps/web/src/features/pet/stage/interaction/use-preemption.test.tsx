// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { useCurrentHour, useInteractionPreemption } from './use-preemption';
import type { CancelReason } from '@/features/avatar';
import type { InteractionPreemptState } from './preemption';

const idle: InteractionPreemptState = {
  voiceActive: false, sleeping: false, quiet: false, dnd: false,
};

afterEach(() => vi.useRealTimers());

describe('useInteractionPreemption', () => {
  it('状态跃迁只取消一次；cancel 回调变化不重复触发，恢复后不自动重播', () => {
    const firstCancel = vi.fn();
    const { rerender } = renderHook(
      ({ state, cancel }: { state: InteractionPreemptState; cancel: (reason: CancelReason) => void }) =>
        useInteractionPreemption(state, cancel),
      { initialProps: { state: idle, cancel: firstCancel } },
    );
    expect(firstCancel).not.toHaveBeenCalled();

    const talking = { ...idle, voiceActive: true };
    act(() => rerender({ state: talking, cancel: firstCancel }));
    expect(firstCancel).toHaveBeenCalledTimes(1);
    expect(firstCancel).toHaveBeenLastCalledWith('voice');

    const nextCancel = vi.fn();
    act(() => rerender({ state: talking, cancel: nextCancel }));
    expect(nextCancel).not.toHaveBeenCalled();
    expect(firstCancel).toHaveBeenCalledTimes(1);

    act(() => rerender({ state: idle, cancel: nextCancel }));
    expect(nextCancel).not.toHaveBeenCalled();
    act(() => rerender({ state: { ...idle, sleeping: true, quiet: true, dnd: true }, cancel: nextCancel }));
    expect(nextCancel).toHaveBeenCalledTimes(1);
    expect(nextCancel).toHaveBeenCalledWith('sleep');
  });

  it('sleep/quiet/dnd 分别上报进入与恢复；同帧多源不合并，恢复不取消', () => {
    const cancel = vi.fn();
    const voiceEdge = vi.fn();
    const availabilityEdge = vi.fn();
    const { rerender } = renderHook(
      ({ state }: { state: InteractionPreemptState }) =>
        useInteractionPreemption(state, cancel, voiceEdge, 0, availabilityEdge),
      { initialProps: { state: idle } },
    );
    expect(availabilityEdge).not.toHaveBeenCalled();

    const allActive = { ...idle, sleeping: true, quiet: true, dnd: true };
    act(() => rerender({ state: allActive }));
    expect(availabilityEdge.mock.calls).toEqual([
      ['sleep', true], ['quiet', true], ['dnd', true],
    ]);
    expect(cancel).not.toHaveBeenCalled(); // 每个进入事件由分发器统一 cancel 一次。

    act(() => rerender({ state: allActive }));
    expect(availabilityEdge).toHaveBeenCalledTimes(3);

    act(() => rerender({ state: idle }));
    expect(availabilityEdge.mock.calls.slice(3)).toEqual([
      ['sleep', false], ['quiet', false], ['dnd', false],
    ]);
    expect(cancel).not.toHaveBeenCalled();
  });

  it('conversation 复位静默同步 voice，不伪造 voice-end；之后新 IPC start 仍可进入', () => {
    const cancel = vi.fn();
    const voiceEdge = vi.fn();
    const { rerender } = renderHook(
      ({ state, revision }: { state: InteractionPreemptState; revision: number }) =>
        useInteractionPreemption(state, cancel, voiceEdge, revision),
      { initialProps: { state: idle, revision: 0 } },
    );
    const talking = { ...idle, voiceActive: true };
    act(() => rerender({ state: talking, revision: 0 }));
    expect(voiceEdge).toHaveBeenLastCalledWith(true);

    // conversation 同时把 voiceState 置 idle 并递增 revision：不是正常说完。
    act(() => rerender({ state: idle, revision: 1 }));
    expect(voiceEdge).toHaveBeenCalledTimes(1);
    expect(voiceEdge).not.toHaveBeenCalledWith(false);
    expect(cancel).not.toHaveBeenCalled();

    const nextTalking = { ...idle, voiceActive: true };
    act(() => rerender({ state: nextTalking, revision: 1 }));
    expect(voiceEdge).toHaveBeenCalledTimes(2);
    expect(voiceEdge).toHaveBeenLastCalledWith(true);
  });

  it('无其他渲染时也在跨整点后更新小时', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 11, 14, 22, 59, 59, 900));
    const { result, unmount } = renderHook(() => useCurrentHour());
    expect(result.current).toBe(22);
    act(() => { vi.advanceTimersByTime(130); });
    expect(result.current).toBe(23);
    unmount();
  });
});
