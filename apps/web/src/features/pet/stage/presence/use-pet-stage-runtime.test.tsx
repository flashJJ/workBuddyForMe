// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { PerformanceSessionRuntime } from '@/features/stage/session';

vi.mock('@/features/avatar', () => ({ registerPetSessionSnapshot: vi.fn() }));
vi.mock('../../pet-bridge', () => ({
  getPetBridge: () => ({
    onPresence: () => () => undefined,
    reportPresenceConfig: vi.fn(),
    reportPrivacy: vi.fn(),
    reportFirstInteraction: vi.fn(),
  }),
}));
vi.mock('@/features/voice', () => ({
  useVoiceSettings: () => ({
    settings: {
      petPresenceEnabled: true, petPresenceSensitivity: 'balanced',
      petTypingEnabled: false, petPrivacyMode: 'off',
    },
  }),
}));

import { usePetStageRuntime } from './use-pet-stage-runtime';

describe('usePetStageRuntime presence 行为切换（避免 work-focus 锁死/behavior.idle 阻塞步态）', () => {
  it('presence 新行为抢占 playBehaviorNow；idle 释放 stopBehavior；非 presence 仍走 playBehavior', () => {
    let writers: { body?: (intent: { owner?: string; payload?: unknown }) => void } = {};
    const session = {
      bind: vi.fn((next) => { writers = next; return () => undefined; }),
      submit: vi.fn(),
      getSnapshot: () => ({}),
    } as unknown as PerformanceSessionRuntime;
    const controller = {
      playBehavior: vi.fn(() => true),
      playBehaviorNow: vi.fn(() => true),
      stopBehavior: vi.fn(() => true),
    };
    const controllerRef = { current: controller };
    const { unmount } = renderHook(() => usePetStageRuntime({
      workState: 'idle', canPlay: true, quiet: false, controllerRef, session,
    }));
    expect(typeof writers.body).toBe('function');
    writers.body!({ owner: 'presence', payload: 'behavior.work-focus' });
    expect(controller.playBehaviorNow).toHaveBeenCalledWith('behavior.work-focus');
    expect(controller.playBehavior).not.toHaveBeenCalled();
    writers.body!({ owner: 'presence', payload: 'behavior.idle' });
    expect(controller.stopBehavior).toHaveBeenCalledTimes(1);
    writers.body!({ owner: 'script', payload: 'behavior.bow' });
    expect(controller.playBehavior).toHaveBeenCalledWith('behavior.bow');
    expect(controller.playBehaviorNow).toHaveBeenCalledTimes(1);
    unmount();
  });
});
