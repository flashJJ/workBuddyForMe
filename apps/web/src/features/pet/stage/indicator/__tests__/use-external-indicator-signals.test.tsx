// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  useExternalIndicatorSignals,
  type UseExternalIndicatorSignalsOptions,
} from '../use-external-indicator-signals';
import type { IndicatorExternalInvalidationReason } from '../external-indicator-signals';

const S1 = 'target-1@4:s1:1';
const S2 = 'target-1@5:s2:2';

type HookProps = UseExternalIndicatorSignalsOptions;

function setup(initial: HookProps) {
  return renderHook((props: HookProps) => useExternalIndicatorSignals(props), {
    initialProps: initial,
  });
}

beforeEach(() => {
  vi.useFakeTimers();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('v7.9 Task 6 外部信号 hook 严格校验与会话绑定', () => {
  it('无信号/无 active session 不回归：不产生门控、不触发失效、无定时器', () => {
    const onInvalidate = vi.fn();
    const idle = setup({ sessionKey: null, onInvalidate, gateSignals: { meeting: true } });
    expect(idle.result.current.gateSignals).toEqual({ meeting: false, game: false });
    expect(idle.result.current.ingest({
      type: 'invalidation', sessionKey: S1, reason: 'occluded',
    })).toBe(false);
    expect(onInvalidate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
    idle.unmount();

    const active = setup({ sessionKey: S1, onInvalidate });
    expect(active.result.current.gateSignals).toEqual({ meeting: false, game: false });
    expect(active.result.current.ingest(null)).toBe(false);
    expect(active.result.current.ingest('occluded')).toBe(false);
    expect(active.result.current.ingest({
      type: 'invalidation', sessionKey: S1, reason: 'expired',
    })).toBe(false);
    expect(onInvalidate).not.toHaveBeenCalled();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('失效信号仅对当前会话生效且同会话去重；旧 session 信号与非法信号被拒绝', () => {
    const onInvalidate = vi.fn();
    const { result } = setup({ sessionKey: S1, onInvalidate });
    const occluded = { type: 'invalidation', sessionKey: S1, reason: 'occluded' };
    expect(result.current.ingest(occluded)).toBe(true);
    expect(onInvalidate).toHaveBeenCalledTimes(1);
    expect(onInvalidate).toHaveBeenLastCalledWith('occluded');
    expect(result.current.ingest(occluded)).toBe(false);
    expect(result.current.ingest({
      type: 'invalidation', sessionKey: S1, reason: 'window-closed',
    })).toBe(false);
    expect(result.current.ingest({
      type: 'invalidation', sessionKey: S2, reason: 'scroll-gone',
    })).toBe(false);
    expect(onInvalidate).toHaveBeenCalledTimes(1);
    expect(vi.getTimerCount()).toBe(0);
  });

  it('门控信号严格布尔校验；只做加法，不影响 base gate 与 origin 语义', () => {
    const { result, rerender } = setup({ sessionKey: S1 });
    expect(result.current.ingest({
      type: 'gate', sessionKey: S1, key: 'meeting', active: 'true',
    })).toBe(false);
    expect(result.current.ingest({
      type: 'gate', sessionKey: S1, key: 'game', active: 1,
    })).toBe(false);
    expect(result.current.gateSignals).toEqual({ meeting: false, game: false });

    act(() => {
      expect(result.current.ingest({
        type: 'gate', sessionKey: S1, key: 'meeting', active: true,
      })).toBe(true);
    });
    expect(result.current.gateSignals).toEqual({ meeting: true, game: false });

    rerender({ sessionKey: S1, gateSignals: { meeting: 'yes', game: true } });
    expect(result.current.gateSignals).toEqual({ meeting: true, game: true });

    rerender({ sessionKey: S1, gateSignals: { meeting: false, game: false } });
    expect(result.current.gateSignals).toEqual({ meeting: true, game: false });
  });

  it('会话切换清空旧会话门控与失效状态；旧会话信号不影响新会话', () => {
    const onInvalidate = vi.fn();
    const { result, rerender } = setup({ sessionKey: S1, onInvalidate });
    act(() => {
      expect(result.current.ingest({
        type: 'gate', sessionKey: S1, key: 'meeting', active: true,
      })).toBe(true);
    });
    expect(result.current.gateSignals.meeting).toBe(true);

    rerender({ sessionKey: S2, onInvalidate });
    expect(result.current.gateSignals).toEqual({ meeting: false, game: false });
    expect(result.current.ingest({
      type: 'invalidation', sessionKey: S1, reason: 'occluded',
    })).toBe(false);
    expect(result.current.ingest({
      type: 'gate', sessionKey: S1, key: 'meeting', active: true,
    })).toBe(false);
    expect(onInvalidate).not.toHaveBeenCalled();

    act(() => {
      expect(result.current.ingest({
        type: 'gate', sessionKey: S2, key: 'game', active: true,
      })).toBe(true);
    });
    expect(result.current.gateSignals).toEqual({ meeting: false, game: true });
    act(() => {
      expect(result.current.ingest({
        type: 'invalidation', sessionKey: S2, reason: 'user-clicked-elsewhere',
      })).toBe(true);
    });
    expect(onInvalidate).toHaveBeenCalledWith('user-clicked-elsewhere');
  });
});

describe('v7.9 Task 6 外部信号订阅生命周期', () => {
  it('订阅回调仅对当前会话生效；切换会话与卸载取消订阅并屏蔽迟到回调', () => {
    const onInvalidate = vi.fn();
    const emitters: Array<(raw: unknown) => void> = [];
    const unsubscribe = vi.fn();
    const subscribe = vi.fn((emit: (raw: unknown) => void) => {
      emitters.push(emit);
      return unsubscribe;
    });
    const { result, rerender, unmount } = setup({ sessionKey: S1, onInvalidate, subscribe });
    expect(subscribe).toHaveBeenCalledTimes(1);
    const firstEmit = emitters[0]!;

    act(() => {
      firstEmit({ type: 'gate', sessionKey: S1, key: 'game', active: true });
    });
    expect(result.current.gateSignals.game).toBe(true);
    act(() => {
      firstEmit({ type: 'gate', sessionKey: S2, key: 'meeting', active: true });
      firstEmit({ type: 'invalidation', sessionKey: S2, reason: 'occluded' });
    });
    expect(result.current.gateSignals.meeting).toBe(false);
    expect(onInvalidate).not.toHaveBeenCalled();

    rerender({ sessionKey: S2, onInvalidate, subscribe });
    expect(unsubscribe).toHaveBeenCalledTimes(1);
    expect(subscribe).toHaveBeenCalledTimes(2);
    expect(result.current.gateSignals).toEqual({ meeting: false, game: false });
    // 旧订阅的迟到回调不得影响新会话。
    act(() => {
      firstEmit({ type: 'invalidation', sessionKey: S2, reason: 'occluded' });
      firstEmit({ type: 'gate', sessionKey: S2, key: 'meeting', active: true });
    });
    expect(onInvalidate).not.toHaveBeenCalled();
    expect(result.current.gateSignals).toEqual({ meeting: false, game: false });

    const secondEmit = emitters[1]!;
    act(() => {
      secondEmit({ type: 'invalidation', sessionKey: S2, reason: 'scroll-gone' });
    });
    expect(onInvalidate).toHaveBeenCalledWith('scroll-gone');

    unmount();
    expect(unsubscribe).toHaveBeenCalledTimes(2);
    act(() => {
      secondEmit({ type: 'invalidation', sessionKey: S2, reason: 'window-closed' });
    });
    expect(onInvalidate).toHaveBeenCalledTimes(1);
  });

  it('卸载后 ingest 拒绝信号；订阅抛错不影响后续与清理', () => {
    const onInvalidate = vi.fn();
    const { result, unmount } = setup({ sessionKey: S1, onInvalidate });
    unmount();
    expect(result.current.ingest({
      type: 'invalidation', sessionKey: S1, reason: 'occluded',
    })).toBe(false);
    expect(onInvalidate).not.toHaveBeenCalled();

    const throwing = vi.fn(() => { throw new Error('boom'); });
    const broken = setup({ sessionKey: S1, onInvalidate, subscribe: throwing });
    expect(throwing).toHaveBeenCalledTimes(1);
    expect(broken.result.current.gateSignals).toEqual({ meeting: false, game: false });
    broken.unmount();
    expect(onInvalidate).not.toHaveBeenCalled();
  });

  it('订阅同步回调在挂载后可被接受，且 reason 类型限定为四类外部失效原因', () => {
    const reasons: IndicatorExternalInvalidationReason[] = [];
    const subscribe = (emit: (raw: unknown) => void) => {
      emit({ type: 'invalidation', sessionKey: S1, reason: 'occluded' });
    };
    const { unmount } = setup({
      sessionKey: S1,
      onInvalidate: (reason) => reasons.push(reason),
      subscribe,
    });
    expect(reasons).toEqual(['occluded']);
    unmount();
  });
});
