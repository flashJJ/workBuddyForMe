// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { WbfmPetBridge } from '@wbfm/shared/pet';
import { useExternalIndicatorSignals } from '../use-external-indicator-signals';

const S1 = 'target-1@4:s1:1';
const S2 = 'target-1@5:s2:2';

function installPet(partial: Partial<WbfmPetBridge>): void {
  window.wbfm = { ...(window.wbfm ?? {}), pet: partial as WbfmPetBridge };
}

afterEach(() => {
  cleanup();
  delete window.wbfm;
});

describe('v7.9 Task 6 外部信号默认订阅 preload 桥', () => {
  it('非桌面/无桥/旧桥无 API 时 no-op，不抛错不产生信号', () => {
    const onInvalidate = vi.fn();
    const idle = renderHook(() => useExternalIndicatorSignals({ sessionKey: S1, onInvalidate }));
    expect(idle.result.current.gateSignals).toEqual({ meeting: false, game: false });
    idle.unmount();

    installPet({});
    const legacy = renderHook(() => useExternalIndicatorSignals({ sessionKey: S1, onInvalidate }));
    expect(legacy.result.current.gateSignals).toEqual({ meeting: false, game: false });
    legacy.unmount();
    expect(onInvalidate).not.toHaveBeenCalled();
  });

  it('经桥订阅外部信号：仅当前会话生效，非法/旧会话/重复/卸载后迟到信号丢弃', () => {
    const listeners: Array<(raw: unknown) => void> = [];
    const unsubscribe = vi.fn();
    const onApproachExternalSignal = vi.fn((cb: (signal: unknown) => void) => {
      listeners.push(cb);
      return unsubscribe;
    });
    installPet({ onApproachExternalSignal });
    const onInvalidate = vi.fn();
    const { unmount } = renderHook(() => useExternalIndicatorSignals({ sessionKey: S1, onInvalidate }));
    expect(onApproachExternalSignal).toHaveBeenCalledTimes(1);
    const emit = listeners[0]!;

    act(() => {
      emit({ type: 'invalidation', sessionKey: S1, reason: 'occluded' });
    });
    expect(onInvalidate).toHaveBeenCalledWith('occluded');
    act(() => {
      emit({ type: 'invalidation', sessionKey: S1, reason: 'occluded' });
      emit({ type: 'invalidation', sessionKey: S1, reason: 'expired' });
      emit({ type: 'invalidation', sessionKey: S1, reason: 'bad' });
      emit({ type: 'invalidation', sessionKey: S2, reason: 'window-closed' });
      emit(null);
      emit('occluded');
    });
    expect(onInvalidate).toHaveBeenCalledTimes(1);

    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    act(() => {
      emit({ type: 'invalidation', sessionKey: S1, reason: 'window-closed' });
    });
    expect(onInvalidate).toHaveBeenCalledTimes(1);
  });

  it('会话切换取消旧订阅并重订阅；旧回调迟到不影响新会话；门控信号同桥生效', () => {
    const listeners: Array<(raw: unknown) => void> = [];
    const unsubscribes = [vi.fn(), vi.fn()];
    let index = 0;
    const onApproachExternalSignal = vi.fn((cb: (signal: unknown) => void) => {
      const current = index;
      index += 1;
      listeners.push(cb);
      return unsubscribes[current]!;
    });
    installPet({ onApproachExternalSignal });
    const onInvalidate = vi.fn();
    const { result, rerender, unmount } = renderHook(
      (props: { sessionKey: string | null }) =>
        useExternalIndicatorSignals({ sessionKey: props.sessionKey, onInvalidate }),
      { initialProps: { sessionKey: S1 as string | null } },
    );
    expect(onApproachExternalSignal).toHaveBeenCalledTimes(1);
    rerender({ sessionKey: null });
    expect(unsubscribes[0]).toHaveBeenCalledTimes(1);
    rerender({ sessionKey: S2 });
    expect(onApproachExternalSignal).toHaveBeenCalledTimes(2);
    const [oldEmit, newEmit] = listeners;
    act(() => {
      oldEmit!({ type: 'invalidation', sessionKey: S2, reason: 'occluded' });
      newEmit!({ type: 'gate', sessionKey: S2, key: 'meeting', active: true });
      newEmit!({ type: 'invalidation', sessionKey: S2, reason: 'user-clicked-elsewhere' });
    });
    expect(onInvalidate).toHaveBeenCalledWith('user-clicked-elsewhere');
    expect(result.current.gateSignals.meeting).toBe(true);
    unmount();
    expect(unsubscribes[1]).toHaveBeenCalledTimes(1);
  });

  it('显式 subscribe 仍优先于桥；桥订阅抛错按 no-op 处理', () => {
    const bridgeSubscribe = vi.fn((_cb: (raw: unknown) => void) => () => undefined);
    installPet({ onApproachExternalSignal: bridgeSubscribe });
    const explicit = vi.fn((_emit: (raw: unknown) => void) => () => undefined);
    const first = renderHook(() => useExternalIndicatorSignals({
      sessionKey: S1, subscribe: explicit,
    }));
    expect(explicit).toHaveBeenCalledTimes(1);
    expect(bridgeSubscribe).not.toHaveBeenCalled();
    first.unmount();

    installPet({
      onApproachExternalSignal: () => { throw new Error('bridge-broken'); },
    });
    const broken = renderHook(() => useExternalIndicatorSignals({ sessionKey: S1 }));
    expect(broken.result.current.gateSignals).toEqual({ meeting: false, game: false });
    broken.unmount();
  });
});
