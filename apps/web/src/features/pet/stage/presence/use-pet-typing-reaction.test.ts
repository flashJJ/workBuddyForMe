// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  MOUSE_PULSE_FLASH_MS,
  PRESENCE_RETURN_COOLDOWN_MS,
  TYPING_LONG_MS,
  TYPING_PULSE_INTERVAL_MS,
  usePetTypingReaction,
} from './use-pet-typing-reaction';
import type { PetPresenceState } from '@wbfm/shared/pet';

function makeController() {
  return {
    flashExpression: vi.fn(),
    playIdleMotion: vi.fn(),
    playSquash: vi.fn(),
  };
}

describe('usePetTypingReaction（打字可见反馈）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('开始输入时给出「注意到」表情与待机动作', () => {
    const controller = makeController();
    const controllerRef = { current: controller };
    const { rerender } = renderHook(
      ({ typing }) => usePetTypingReaction({ typing, enabled: true, controllerRef }),
      { initialProps: { typing: false } },
    );

    rerender({ typing: true });

    expect(controller.flashExpression).toHaveBeenCalledWith('surprise', expect.any(Number), 1);
    expect(controller.playIdleMotion).toHaveBeenCalledTimes(1);
    // v7.66：VRM/Live2D 都有的轻弹跳，不再只有三个点
    expect(controller.playSquash).toHaveBeenCalledTimes(1);
  });

  it('持续输入按间隔轻反馈，停止后收尾表情', () => {
    const controller = makeController();
    const controllerRef = { current: controller };
    const { rerender } = renderHook(
      ({ typing }) => usePetTypingReaction({ typing, enabled: true, controllerRef }),
      { initialProps: { typing: true } },
    );

    act(() => {
      vi.advanceTimersByTime(TYPING_PULSE_INTERVAL_MS);
    });
    expect(controller.flashExpression).toHaveBeenCalledWith('joy', expect.any(Number), 1);
    // v7.66：每 8s 轻反馈带轻弹跳，且下一拍轮换轻表情
    expect(controller.playSquash).toHaveBeenCalledTimes(2);
    act(() => {
      vi.advanceTimersByTime(TYPING_PULSE_INTERVAL_MS);
    });
    expect(controller.flashExpression).toHaveBeenCalledWith('smirk', expect.any(Number), 1);

    rerender({ typing: false });
    expect(controller.flashExpression).toHaveBeenLastCalledWith('joy', expect.any(Number), 2);
    expect(controller.playSquash).toHaveBeenCalledTimes(4);
  });

  it('连续输入达到阈值回调一次长时事件', () => {
    const onLongTyping = vi.fn();
    const controllerRef = { current: makeController() };
    renderHook(() =>
      usePetTypingReaction({ typing: true, enabled: true, controllerRef, onLongTyping }),
    );

    act(() => {
      vi.advanceTimersByTime(TYPING_LONG_MS - 1);
    });
    expect(onLongTyping).not.toHaveBeenCalled();
    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(onLongTyping).toHaveBeenCalledTimes(1);
  });

  it('v7.66：用户从闲置/离开回到活跃时轻问候（带冷却），鼠标活动脉冲给轻反馈', () => {
    const controller = makeController();
    const controllerRef = { current: controller };
    const onReturn = vi.fn();
    const { rerender } = renderHook(
      ({ state, pulse }: { state: PetPresenceState; pulse: number }) =>
        usePetTypingReaction({ typing: false, enabled: true, controllerRef, presenceState: state, mousePulse: pulse, onReturn }),
      { initialProps: { state: 'idle' as PetPresenceState, pulse: 0 } },
    );
    rerender({ state: 'active', pulse: 0 });
    expect(controller.flashExpression).toHaveBeenCalledWith('joy', expect.any(Number), 1);
    expect(controller.playSquash).toHaveBeenCalledTimes(1);
    expect(onReturn).toHaveBeenCalledTimes(1);

    // 冷却期内再次 idle→active 不重复问候；到期后可再次触发
    rerender({ state: 'idle', pulse: 0 });
    rerender({ state: 'active', pulse: 0 });
    expect(onReturn).toHaveBeenCalledTimes(1);
    act(() => {
      vi.advanceTimersByTime(PRESENCE_RETURN_COOLDOWN_MS);
    });
    rerender({ state: 'idle', pulse: 0 });
    rerender({ state: 'active', pulse: 0 });
    expect(onReturn).toHaveBeenCalledTimes(2);

    // 鼠标活动脉冲：轻表情 + 轻弹跳
    const before = controller.flashExpression.mock.calls.length;
    rerender({ state: 'active', pulse: 1 });
    expect(controller.flashExpression).toHaveBeenCalledWith('joy', MOUSE_PULSE_FLASH_MS, 1);
    expect(controller.flashExpression.mock.calls.length).toBe(before + 1);
  });

  it('关闭反馈或剧本播放期间不发表情', () => {
    const controller = makeController();
    const controllerRef = { current: controller };
    const playing = vi.fn(() => true);
    const { rerender } = renderHook(
      ({ typing, enabled }) =>
        usePetTypingReaction({ typing, enabled, controllerRef, isScriptPlaying: playing }),
      { initialProps: { typing: false, enabled: false } },
    );

    rerender({ typing: true, enabled: false });
    act(() => {
      vi.advanceTimersByTime(TYPING_PULSE_INTERVAL_MS);
    });
    expect(controller.flashExpression).not.toHaveBeenCalled();
    expect(controller.playIdleMotion).not.toHaveBeenCalled();

    rerender({ typing: false, enabled: true });
    // 剧本播放中，收尾表情也要挡住
    expect(controller.flashExpression).not.toHaveBeenCalled();
  });
});
