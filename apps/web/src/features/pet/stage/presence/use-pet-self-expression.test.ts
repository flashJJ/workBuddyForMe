// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SelfDesire } from '@wbfm/shared/types';
import { usePetSelfExpression } from './use-pet-self-expression';

const LAST_ACTIVE_KEY = 'wbfm.pet.lastActiveAt';
const CHECK_MS = 15_000;
const IDLE_MS = 10 * 60 * 1000;
const GAP_MS = 20 * 60 * 1000;

const DESIRE: SelfDesire = {
  id: '1',
  selfKey: 'vrm:builtin:xuetuan',
  kind: 'care',
  content: '我想问他昨晚睡够没有。',
  intensity: 0.8,
  status: 'open',
  source: 'extract',
  originMemoryId: null,
  cooldownUntil: null,
  expiresAt: null,
  lastActedAt: null,
  actCount: 0,
  createdAt: '2026-11-28T00:00:00.000Z',
  updatedAt: '2026-11-28T00:00:00.000Z',
};

function makeController() {
  return { flashExpression: vi.fn(), playIdleMotion: vi.fn() };
}

function setLastActive(msAgo: number): void {
  window.localStorage.setItem(LAST_ACTIVE_KEY, String(Date.now() - msAgo));
}

describe('usePetSelfExpression（心愿小动作）', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    window.localStorage.clear();
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('待机达到门槛后领取心愿：说一句 + 表情 + 待机动作', async () => {
    setLastActive(IDLE_MS + 1000);
    const controller = makeController();
    const claim = vi.fn().mockResolvedValue(DESIRE);
    const speak = vi.fn();
    renderHook(() =>
      usePetSelfExpression({
        enabled: true,
        sleeping: false,
        voiceState: 'idle',
        controllerRef: { current: controller },
        speak,
        claim,
        idleThresholdMs: IDLE_MS,
        minGapMs: GAP_MS,
        checkIntervalMs: CHECK_MS,
      }),
    );

    await act(async () => {
      vi.advanceTimersByTime(CHECK_MS);
    });

    expect(claim).toHaveBeenCalledTimes(1);
    expect(speak).toHaveBeenCalledWith(DESIRE.content, expect.any(Number));
    expect(controller.flashExpression).toHaveBeenCalledWith('joy', expect.any(Number), 1);
    expect(controller.playIdleMotion).toHaveBeenCalledTimes(1);
  });

  it('未到待机门槛、关闭、睡眠、说话、剧本播放时都不领取', async () => {
    setLastActive(1000);
    const claim = vi.fn().mockResolvedValue(DESIRE);
    const { rerender } = renderHook(
      (props: { enabled: boolean; sleeping: boolean; voiceState: string; script: boolean }) =>
        usePetSelfExpression({
          enabled: props.enabled,
          sleeping: props.sleeping,
          voiceState: props.voiceState,
          controllerRef: { current: makeController() },
          speak: vi.fn(),
          claim,
          isScriptPlaying: () => props.script,
          idleThresholdMs: IDLE_MS,
          minGapMs: GAP_MS,
          checkIntervalMs: CHECK_MS,
        }),
      { initialProps: { enabled: true, sleeping: false, voiceState: 'idle', script: true } },
    );

    await act(async () => {
      vi.advanceTimersByTime(IDLE_MS + CHECK_MS);
    });
    expect(claim).not.toHaveBeenCalled();

    rerender({ enabled: false, sleeping: false, voiceState: 'idle', script: false });
    await act(async () => {
      vi.advanceTimersByTime(CHECK_MS);
    });
    expect(claim).not.toHaveBeenCalled();

    rerender({ enabled: true, sleeping: true, voiceState: 'idle', script: false });
    await act(async () => {
      vi.advanceTimersByTime(CHECK_MS);
    });
    expect(claim).not.toHaveBeenCalled();

    rerender({ enabled: true, sleeping: false, voiceState: 'speaking', script: false });
    await act(async () => {
      vi.advanceTimersByTime(CHECK_MS);
    });
    expect(claim).not.toHaveBeenCalled();

    rerender({ enabled: true, sleeping: false, voiceState: 'idle', script: false });
    await act(async () => {
      vi.advanceTimersByTime(CHECK_MS);
    });
    expect(claim).toHaveBeenCalledTimes(1);
  });

  it('两次表达至少间隔 20 分钟；空结果也顺延，不每 15 秒重试', async () => {
    setLastActive(IDLE_MS + 1000);
    const claim = vi
      .fn()
      .mockResolvedValueOnce(DESIRE)
      .mockResolvedValueOnce(null)
      .mockResolvedValueOnce(DESIRE);
    renderHook(() =>
      usePetSelfExpression({
        enabled: true,
        sleeping: false,
        voiceState: 'idle',
        controllerRef: { current: makeController() },
        speak: vi.fn(),
        claim,
        idleThresholdMs: IDLE_MS,
        minGapMs: GAP_MS,
        checkIntervalMs: CHECK_MS,
      }),
    );

    await act(async () => {
      vi.advanceTimersByTime(CHECK_MS);
    });
    expect(claim).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(GAP_MS - CHECK_MS);
    });
    expect(claim).toHaveBeenCalledTimes(1);

    await act(async () => {
      vi.advanceTimersByTime(CHECK_MS);
    });
    expect(claim).toHaveBeenCalledTimes(2);

    await act(async () => {
      vi.advanceTimersByTime(GAP_MS);
    });
    // 第二次返回 null：同样顺延一个间隔，20 分钟后才再次尝试
    expect(claim).toHaveBeenCalledTimes(3);
  });
});
