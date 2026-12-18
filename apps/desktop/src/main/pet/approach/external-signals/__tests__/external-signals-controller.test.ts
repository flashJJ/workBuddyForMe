import { describe, expect, it } from 'vitest';
import {
  PET_APPROACH_EXTERNAL_SIGNAL_CHANNEL,
  parsePetApproachExternalSignal,
} from '@wbfm/shared/pet';
import {
  ApproachExternalSignalsController,
  createApproachExternalSignalSender,
  createRectPointHitTest,
} from '..';
import {
  TARGET,
  approachEvent,
  createFakeHook,
  createFakeScheduler,
  flushMicrotasks,
  matchObservation,
} from './fixtures';

function setup(overrides: Partial<ConstructorParameters<typeof ApproachExternalSignalsController>[0]> = {}) {
  const sent: unknown[] = [];
  const logs: string[] = [];
  const hook = createFakeHook();
  const scheduler = createFakeScheduler();
  const controller = new ApproachExternalSignalsController({
    send: (signal) => sent.push(signal),
    isPointInsidePet: () => false,
    isPointInsideTarget: () => false,
    hookFactory: hook.factory,
    setTimeout: scheduler.setTimeout,
    clearTimeout: scheduler.clearTimeout,
    confirmCount: 1,
    throttleMs: 0,
    pollIntervalMs: 1000,
    pollMaxIntervalMs: 4000,
    log: (code) => logs.push(code),
    ...overrides,
  });
  return { controller, sent, logs, hook, scheduler };
}

describe('v7.9 Task 6 desktop 外部信号控制器 session 绑定', () => {
  it('仅 active 会话安装监控；停止/替换/epoch 变更/销毁卸载并丢弃迟到回调', () => {
    const { controller, hook, sent } = setup();
    expect(controller.isActive()).toBe(false);
    controller.sync(approachEvent({ phase: 'indicating', sessionId: 's1', epoch: 1 }));
    expect(hook.factory).toHaveBeenCalledTimes(1);
    expect(controller.currentSessionKey()).toBe('s1:1');
    controller.sync(approachEvent({ phase: 'indicating', sessionId: 's1', epoch: 1 }));
    expect(hook.factory).toHaveBeenCalledTimes(1);
    const first = hook.all[0]!;

    controller.sync(approachEvent({ phase: 'stopped', sessionId: 's1', epoch: 1 }));
    expect(controller.isActive()).toBe(false);
    expect(hook.stopCount()).toBe(1);
    first.onEvent({ kind: 'click', x: 10, y: 10 });
    expect(sent).toEqual([]);

    controller.sync(approachEvent({ phase: 'arrived', sessionId: 's2', epoch: 1 }));
    expect(hook.factory).toHaveBeenCalledTimes(2);
    first.onEvent({ kind: 'click', x: 10, y: 10 });
    expect(sent).toEqual([]);
    hook.emit({ kind: 'click', x: 10, y: 10 });
    expect(sent).toEqual([
      { type: 'invalidation', sessionKey: 's2:1', reason: 'user-clicked-elsewhere' },
    ]);
    expect(Object.keys(sent[0] as Record<string, unknown>).sort())
      .toEqual(['reason', 'sessionKey', 'type']);

    controller.dispose();
    expect(controller.isActive()).toBe(false);
    hook.emit({ kind: 'click', x: 10, y: 10 });
    expect(sent).toHaveLength(1);
    controller.sync(approachEvent({ phase: 'indicating', sessionId: 's3', epoch: 1 }));
    expect(hook.factory).toHaveBeenCalledTimes(2);
    expect(controller.isActive()).toBe(false);
  });

  it('epoch 变更或目标变化触发替换；inactive/缺失目标不安装', () => {
    const { controller, hook } = setup();
    for (const event of [
      approachEvent({ phase: 'idle' }),
      approachEvent({ phase: 'stopped' }),
      approachEvent({ phase: 'indicating', target: null }),
      approachEvent({ phase: 'indicating', sessionId: null }),
    ]) {
      controller.sync(event);
      expect(controller.isActive()).toBe(false);
    }
    expect(hook.factory).not.toHaveBeenCalled();
    controller.sync(approachEvent({ phase: 'approaching', sessionId: 's1', epoch: 1 }));
    controller.sync(approachEvent({ phase: 'indicating', sessionId: 's1', epoch: 2 }));
    expect(controller.currentSessionKey()).toBe('s1:2');
    controller.sync(approachEvent({
      phase: 'indicating', sessionId: 's1', epoch: 2,
      target: { ...TARGET, observationGeneration: 5 },
    }));
    expect(hook.factory).toHaveBeenCalledTimes(3);
    controller.stop();
    expect(controller.isActive()).toBe(false);
  });

  it('同 reason 去重 + 最短发送间隔节流，仅发送白名单字段', async () => {
    let now = 1000;
    const sent: unknown[] = [];
    const hook = createFakeHook();
    const scheduler = createFakeScheduler();
    const controller = new ApproachExternalSignalsController({
      send: (signal) => sent.push(signal),
      isPointInsidePet: () => false,
      isPointInsideTarget: () => true,
      probe: () => matchObservation({ rect: { ...TARGET.targetRect!, x: 640 } }),
      hookFactory: hook.factory,
      setTimeout: scheduler.setTimeout,
      clearTimeout: scheduler.clearTimeout,
      now: () => now,
      throttleMs: 250,
    });
    controller.sync(approachEvent({ phase: 'indicating' }));
    hook.emit({ kind: 'click', x: 1, y: 2 });
    expect(sent).toHaveLength(1);
    hook.emit({ kind: 'click', x: 1, y: 2 });
    expect(sent).toHaveLength(1);
    now = 1100;
    hook.emit({ kind: 'wheel', x: 1, y: 2 });
    await flushMicrotasks();
    expect(sent).toHaveLength(1);
    now = 1300;
    hook.emit({ kind: 'wheel', x: 1, y: 2 });
    await flushMicrotasks();
    expect(sent).toHaveLength(2);
    expect(sent[1]).toEqual({ type: 'invalidation', sessionKey: 's1:1', reason: 'scroll-gone' });
    now = 3000;
    hook.emit({ kind: 'wheel', x: 1, y: 2 });
    await flushMicrotasks();
    expect(sent).toHaveLength(2);
    controller.dispose();
  });
});

describe('v7.9 Task 6 外部信号发送 helper 与命中测试', () => {
  it('仅转发白名单信号；sink 空/抛错不传播；严格解析拒绝额外字段', () => {
    const calls: unknown[][] = [];
    const send = createApproachExternalSignalSender(() => ({
      send: (channel, payload) => { calls.push([channel, payload]); },
    }));
    send({ type: 'invalidation', sessionKey: 's1:1', reason: 'occluded' });
    send({ type: 'invalidation', sessionKey: 's1:1', reason: 'expired' as never });
    send({ type: 'invalidation', sessionKey: ' s1', reason: 'occluded' });
    expect(calls).toEqual([
      [PET_APPROACH_EXTERNAL_SIGNAL_CHANNEL, { type: 'invalidation', sessionKey: 's1:1', reason: 'occluded' }],
    ]);
    expect(parsePetApproachExternalSignal({
      type: 'invalidation', sessionKey: 's1:1', reason: 'occluded', x: 1,
    })).toBeNull();
    expect(() => createApproachExternalSignalSender(() => { throw new Error('x'); })(
      { type: 'invalidation', sessionKey: 's1:1', reason: 'occluded' },
    )).not.toThrow();
    expect(() => createApproachExternalSignalSender(() => ({
      send: () => { throw new Error('destroyed'); },
    }))({ type: 'invalidation', sessionKey: 's1:1', reason: 'occluded' })).not.toThrow();
    expect(createApproachExternalSignalSender(() => null)(
      { type: 'invalidation', sessionKey: 's1:1', reason: 'occluded' },
    )).toBeUndefined();
  });

  it('矩形命中测试含边界；非法尺寸/异常 fail-closed', () => {
    const hit = createRectPointHitTest(() => ({ x: 10, y: 10, width: 100, height: 50 }));
    expect(hit(10, 10)).toBe(true);
    expect(hit(110, 60)).toBe(true);
    expect(hit(111, 60)).toBe(false);
    expect(createRectPointHitTest(() => ({ x: 0, y: 0, width: 0, height: 10 }))(1, 1)).toBe(false);
    expect(createRectPointHitTest(() => { throw new Error('boom'); })(1, 1)).toBe(false);
  });
});
