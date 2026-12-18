// @vitest-environment jsdom
import { act, renderHook } from '@testing-library/react';
import { StrictMode } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  buildInteractionGraph,
  compileContentPackInteractions,
  type InteractionEvent,
} from '@wbfm/shared/schemas';
import { TriggerBus } from '@/features/interaction';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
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

function setup(
  playEvent = vi.fn(() => false),
  onVoiceStart = vi.fn(),
  onDragBegin = vi.fn(),
  onAvailabilityEnter = vi.fn(),
  provided?: InteractionIntentCoordinator,
  extra?: Partial<PetInteractionDispatchOptions>,
  wrapper?: typeof StrictMode,
) {
  const coordinator = provided ?? new InteractionIntentCoordinator({
    now: () => 1_000, createId: () => 'event-1',
  });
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
    onVoiceStart,
    onAvailabilityEnter,
    onDragBegin,
    markActivity,
    reportFirstTouch,
    ...extra,
  };
  const hook = renderHook((value) => usePetInteractionDispatch(value), {
    initialProps: options,
    ...(wrapper ? { wrapper } : {}),
  });
  return { ...hook, coordinator, executor, playEvent, onVoiceStart, onDragBegin, onAvailabilityEnter, markActivity, reportFirstTouch };
}

afterEach(() => {
  performanceHandler = null;
  vi.useRealTimers();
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

  it('语音 start 同轮去重且不吞旧路由；end 后下一轮可再次接管', () => {
    const { result, coordinator, onVoiceStart, playEvent } = setup();
    const start: InteractionEvent = { kind: 'system', signal: 'voice-start' };
    const end: InteractionEvent = { kind: 'system', signal: 'voice-end' };
    act(() => result.current(start));
    act(() => result.current(start));
    expect(onVoiceStart).toHaveBeenCalledTimes(1);
    expect(playEvent).toHaveBeenCalledTimes(1);
    expect(coordinator.snapshot().recent).toHaveLength(1);
    expect(coordinator.snapshot().recent[0]).toMatchObject({ event: 'system:voice-start', takeover: 'voice' });

    act(() => result.current(end));
    act(() => result.current(end));
    expect(playEvent).toHaveBeenCalledTimes(2); // 重复 end 被抑制，首次仍走旧路由
    expect(coordinator.snapshot().recent).toHaveLength(2);

    act(() => result.current(start));
    expect(onVoiceStart).toHaveBeenCalledTimes(2);
    expect(coordinator.snapshot().recent).toHaveLength(3);
  });

  it('drag begin/end 是生命周期，不写触摸冷却、不执行 resolver 动作', () => {
    const { result, coordinator, executor, onDragBegin } = setup();
    act(() => result.current({ kind: 'drag', region: 'body', phase: 'begin' }));
    act(() => result.current({ kind: 'drag', region: 'body', phase: 'end' }));
    expect(executor.dispatchAction).not.toHaveBeenCalled();
    expect(coordinator.snapshot().recent.map((item) => [item.event, item.route])).toEqual([
      ['drag:body:begin', 'takeover'], ['drag:body:end', 'lifecycle'],
    ]);
    expect(onDragBegin).toHaveBeenCalledTimes(1);
  });

  it('availability 进入/恢复只记录生命周期，不刷新活动、不走 resolver，重复状态去重', () => {
    const onAvailabilityEnter = vi.fn();
    const { result, coordinator, markActivity, playEvent, executor, reportFirstTouch, onDragBegin } = setup(
      vi.fn(() => false), vi.fn(), vi.fn(), onAvailabilityEnter,
    );
    const emit = vi.spyOn(TriggerBus, 'emit');
    const on = { kind: 'availability', source: 'dnd', active: true } as const;
    const off = { kind: 'availability', source: 'dnd', active: false } as const;
    act(() => result.current(on));
    act(() => result.current(on));
    act(() => result.current(off));
    expect(markActivity).not.toHaveBeenCalled();
    expect(reportFirstTouch).not.toHaveBeenCalled();
    expect(onDragBegin).not.toHaveBeenCalled();
    expect(executor.dispatchAction).not.toHaveBeenCalled();
    expect(playEvent).not.toHaveBeenCalled();
    expect(emit.mock.calls.map(([event]) => event)).toEqual([on, off]);
    expect(onAvailabilityEnter).toHaveBeenCalledTimes(1);
    expect(onAvailabilityEnter).toHaveBeenCalledWith('dnd');
    expect(coordinator.snapshot().recent.map((item) => [item.event, item.route, item.takeover])).toEqual([
      ['availability:dnd:on', 'takeover', 'dnd'],
      ['availability:dnd:off', 'lifecycle', undefined],
    ]);
  });

  it('主窗中继事件走同一入口，卸载时退订', () => {
    const first = setup();
    expect(performanceHandler).not.toBeNull();
    act(() => {
      performanceHandler?.({ kind: 'interaction', event: { kind: 'system', signal: 'voice-start' } });
    });
    expect(first.markActivity).toHaveBeenCalledTimes(1);
    expect(first.reportFirstTouch).not.toHaveBeenCalled();
    expect(first.coordinator.snapshot().recent[0]).toMatchObject({
      route: 'resolver', origin: 'relay',
    });
    first.unmount();
    expect(performanceHandler).toBeNull();
  });

  it('主窗中继动作与本地事件共用 petSession claims，origin 可区分来源', () => {
    // 主窗 relationship::up → cheer（tap / expression / subtitle），与本地触摸同一 claim 表。
    vi.useFakeTimers();
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    const coordinator = new InteractionIntentCoordinator({
      session: runtime, now: () => 1_000, createId: () => 'relay-evt',
    });
    const { executor, markActivity } = setup(
      vi.fn(() => false), vi.fn(), vi.fn(), vi.fn(), coordinator,
    );
    act(() => {
      performanceHandler?.({
        kind: 'interaction',
        event: { kind: 'relationship', level: 'partner', delta: 1 },
      });
    });
    expect(markActivity).toHaveBeenCalledTimes(1);
    expect(executor.dispatchAction.mock.calls.map(([action]) => action.type)).toEqual([
      'controller.tap', 'controller.flashExpression', 'subtitle.pick',
    ]);
    expect(coordinator.snapshot().recent[0]).toMatchObject({
      route: 'resolver', event: 'relationship:up', origin: 'relay',
    });
    expect(runtime.getSnapshot().claims.map((claim) => claim.key).sort()).toEqual([
      'body:upperBody', 'face', 'subtitle',
    ]);
    coordinator.dispose();
    expect(runtime.getSnapshot().claims).toEqual([]);
  });

  it('v7.71 U6-2：统一内容包 pack.* 交互链可被统一 resolver 命中并执行', () => {
    const compiled = compileContentPackInteractions([
      {
        id: 'pack.test.hello',
        triggerKey: 'touch::head::tap',
        priority: 'normal',
        cooldownMs: 1,
        actions: [{ type: 'controller.flashExpression', tag: 'joy', durationMs: 1000 }],
      },
    ]);
    const { result, executor, coordinator } = setup(
      vi.fn(() => false), vi.fn(), vi.fn(), vi.fn(), undefined, {
        interactionGraph: buildInteractionGraph(compiled.entries),
        interactionChains: compiled.chains,
      },
    );
    act(() => result.current(tap));
    expect(executor.dispatchAction.mock.calls.map(([action]) => action.type)).toEqual([
      'controller.flashExpression',
    ]);
    expect(coordinator.snapshot().recent[0]).toMatchObject({ route: 'resolver' });
  });

  it('v7.71 U2-1：reset 后 availability 同源重报仍生效，恢复后新互动可进入', () => {
    const onAvailabilityEnter = vi.fn();
    const { result, coordinator, executor } = setup(
      vi.fn(() => false), vi.fn(), vi.fn(), onAvailabilityEnter,
    );
    const on = { kind: 'availability', source: 'sleep', active: true } as const;
    act(() => result.current(on));
    act(() => result.current(on));
    expect(onAvailabilityEnter).toHaveBeenCalledTimes(1);

    act(() => coordinator.reset());
    act(() => result.current(on));
    expect(onAvailabilityEnter).toHaveBeenCalledTimes(2);

    act(() => result.current({ kind: 'availability', source: 'sleep', active: false }));
    act(() => result.current(tap));
    expect(executor.dispatchAction.mock.calls.map(([action]) => action.type)).toContain('controller.tap');
    expect(coordinator.snapshot().recent.at(-1)?.route).toBe('resolver');
  });

  it('v7.71 U2-1：reset 后语音重新进入，新轮 start 仍可接管而不被旧轮墓碑阻断', () => {
    const { result, coordinator, onVoiceStart } = setup();
    const start: InteractionEvent = { kind: 'system', signal: 'voice-start' };
    const end: InteractionEvent = { kind: 'system', signal: 'voice-end' };
    act(() => result.current(start));
    act(() => result.current(end));
    act(() => result.current(start));
    expect(onVoiceStart).toHaveBeenCalledTimes(2);

    act(() => coordinator.reset());
    act(() => result.current(start));
    expect(onVoiceStart).toHaveBeenCalledTimes(3);
    expect(
      coordinator.snapshot().recent.filter((item) => item.event === 'system:voice-start'),
    ).toHaveLength(3);
  });

  it('v7.71 U2-1：长按经统一入口走默认高优链，不执行 tap 动作', () => {
    const { result, executor, coordinator, markActivity, reportFirstTouch } = setup();
    act(() => result.current({ kind: 'touch', region: 'head', gesture: 'longpress' }));
    expect(markActivity).toHaveBeenCalledTimes(1);
    expect(reportFirstTouch).toHaveBeenCalledTimes(1);
    expect(executor.dispatchAction.mock.calls.map(([action]) => action.type)).toEqual([
      'interaction.start', 'controller.playSquash', 'controller.flashExpression', 'subtitle.pick',
    ]);
    expect(coordinator.snapshot().recent[0]).toMatchObject({
      route: 'resolver', event: 'touch:head:longpress',
    });
  });

  it('v7.71 U2-1：StrictMode 挂载后中继订阅可用且事件只派发一次', () => {
    const first = setup(vi.fn(() => false), vi.fn(), vi.fn(), vi.fn(), undefined, undefined, StrictMode);
    expect(performanceHandler).not.toBeNull();
    act(() => {
      performanceHandler?.({ kind: 'interaction', event: { kind: 'touch', region: 'head', gesture: 'tap' } });
    });
    expect(first.executor.dispatchAction).toHaveBeenCalledTimes(5);
    expect(first.coordinator.snapshot().recent).toHaveLength(1);
    first.unmount();
    expect(performanceHandler).toBeNull();
  });
});
