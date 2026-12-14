// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InteractionEvent } from '@wbfm/shared/schemas';
import { TriggerBus } from '@/features/interaction';
import { InteractionIntentCoordinator } from '../intent-coordinator';
import { usePetInteractionDispatch, type PetInteractionDispatchOptions } from '../use-pet-interaction-dispatch';

let performanceHandler: ((message: { kind: 'interaction'; event: InteractionEvent }) => void) | null = null;
vi.mock('../../../pet-bridge', () => ({
  getPetBridge: () => ({
    onPerformance: (cb: typeof performanceHandler) => {
      performanceHandler = cb;
      return () => { performanceHandler = null; };
    },
  }),
}));

const tap: InteractionEvent = { kind: 'touch', region: 'head', gesture: 'tap' };

function setup(playEvent = vi.fn(() => false)) {
  const coordinator = new InteractionIntentCoordinator({ now: () => 1_000, createId: () => 'event-1' });
  const executor = { dispatchAction: vi.fn() };
  const markActivity = vi.fn();
  const reportFirstTouch = vi.fn();
  const options: PetInteractionDispatchOptions = {
    coordinator,
    executorRef: { current: executor as never },
    script: { playEvent } as never,
    interactionGraph: undefined,
    relationshipLevel: 3,
    emotionEnabled: true,
    linesEnabled: true,
    mood: 'normal',
    dndEnabled: false,
    dndStartHour: 23,
    dndEndHour: 6,
    voiceActive: false,
    sleeping: false,
    faceAway: false,
    getHasTapClip: () => true,
    markActivity,
    reportFirstTouch,
  };
  const hook = renderHook((value) => usePetInteractionDispatch(value), { initialProps: options });
  return { ...hook, coordinator, executor, playEvent, markActivity, reportFirstTouch };
}

afterEach(() => {
  performanceHandler = null;
  vi.restoreAllMocks();
});

describe('usePetInteractionDispatch', () => {
  it('director 接受时只记录 director，不执行 resolver 动作，TriggerBus 与首次触摸仍保留', () => {
    const emit = vi.spyOn(TriggerBus, 'emit');
    const { result, executor, markActivity, reportFirstTouch, coordinator } = setup(vi.fn(() => true));
    act(() => result.current(tap));
    expect(markActivity).toHaveBeenCalledTimes(1);
    expect(reportFirstTouch).toHaveBeenCalledWith();
    expect(executor.dispatchAction).not.toHaveBeenCalled();
    expect(emit).toHaveBeenCalledWith(tap);
    expect(coordinator.snapshot().recent[0]).toMatchObject({ route: 'director', actions: [] });
  });

  it('普通触摸走真实默认 graph，按原顺序逐步执行并共享事件关联', () => {
    const { result, executor, coordinator } = setup();
    act(() => result.current(tap));
    expect(executor.dispatchAction.mock.calls.map(([action]) => action.type)).toEqual([
      'interaction.start', 'controller.playSquash', 'controller.tap',
      'controller.flashExpression', 'subtitle.pick',
    ]);
    const trace = coordinator.snapshot().recent[0]!;
    expect(trace.route).toBe('resolver');
    expect(trace.actions.filter((action) => action.intentId !== null).every((action) => action.status === 'completed')).toBe(true);
    expect(trace.actions[0]?.status).toBe('lifecycle');
    expect(trace.actions[2]?.intentId).toBe('event-1:action:2');
    expect(trace.activityId).toBe('event-1');
  });

  it('主窗中继事件走同一入口，卸载时退订', () => {
    const first = setup();
    expect(performanceHandler).not.toBeNull();
    act(() => {
      performanceHandler?.({ kind: 'interaction', event: { kind: 'system', signal: 'voice-start' } });
    });
    expect(first.markActivity).toHaveBeenCalledTimes(1);
    expect(first.reportFirstTouch).not.toHaveBeenCalled();
    first.unmount();
    expect(performanceHandler).toBeNull();
  });
});
