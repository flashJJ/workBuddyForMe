// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  TYPING_LONG_MS,
  TYPING_PULSE_INTERVAL_MS,
  usePetTypingReaction,
} from './use-pet-typing-reaction';

function makeController() {
  return { flashExpression: vi.fn(), playIdleMotion: vi.fn() };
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

    rerender({ typing: false });
    expect(controller.flashExpression).toHaveBeenLastCalledWith('joy', expect.any(Number), 2);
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
