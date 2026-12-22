import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InteractionAction, InteractionEvent } from '@wbfm/shared/schemas';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
import { InteractionIntentCoordinator } from './intent-coordinator';

const tap: InteractionEvent = { kind: 'touch', region: 'head', gesture: 'tap' };

describe('InteractionIntentCoordinator', () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it('动作 Intent 提交共享 petSession 的全局资源 claim，TTL 到期精确释放且快照无台词', () => {
    vi.useFakeTimers();
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    const coordinator = new InteractionIntentCoordinator({
      session: runtime, now: () => 1_000, createId: () => 'event-1',
    });
    const execute = vi.fn();
    const actions: InteractionAction[] = [
      { type: 'interaction.start', kind: 'head-touch' },
      { type: 'controller.playSquash', durationMs: 400 },
      { type: 'controller.tap' },
      { type: 'controller.flashExpression', tag: 'joy', durationMs: 2_600 },
      { type: 'subtitle.pick', pool: 'head-tap' },
    ];
    const trace = coordinator.dispatch(tap, actions, execute);
    expect(execute).toHaveBeenCalledTimes(5);
    expect(trace.actions.map((item) => item.status)).toEqual([
      'lifecycle', 'completed', 'completed', 'completed', 'completed',
    ]);
    const byKey = Object.fromEntries(
      runtime.getSnapshot().claims.map((claim) => [claim.key, claim]),
    );
    expect(Object.keys(byKey).sort()).toEqual([
      'body:upperBody', 'face', 'scale:pet', 'subtitle',
    ]);
    expect(byKey['scale:pet']).toMatchObject({
      owner: 'pet-interaction:event-1', priority: 12, intentId: 'event-1:action:1:scale',
      payload: { intentId: 'event-1:action:1', activityId: 'event-1', kind: 'interaction.squash' },
    });
    expect(byKey.face).toMatchObject({
      owner: 'pet-interaction:event-1', priority: 12, intentId: 'event-1:action:3:face',
      payload: { intentId: 'event-1:action:3', kind: 'interaction.expression' },
    });
    expect(byKey.subtitle).toMatchObject({
      intentId: 'event-1:action:4:subtitle',
      payload: { kind: 'interaction.subtitle' },
    });
    const snapshotText = JSON.stringify(runtime.getSnapshot());
    expect(snapshotText).not.toContain('head-tap');
    expect(snapshotText).not.toContain('joy');

    vi.advanceTimersByTime(900);
    expect(runtime.getSnapshot().claims.map((claim) => claim.key).sort()).toEqual([
      'face', 'subtitle',
    ]);
    vi.advanceTimersByTime(1_700);
    expect(runtime.getSnapshot().claims.map((claim) => claim.key)).toEqual(['subtitle']);
    vi.advanceTimersByTime(600);
    expect(runtime.getSnapshot().claims).toEqual([]);
    coordinator.dispose();
  });

  it('共享 session 已被 script 占用时同通道动作拒绝且不执行，其他通道仍提交', () => {
    vi.useFakeTimers();
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    runtime.submit({
      id: 'script-face', owner: 'pet-script:a1', channel: 'face', key: 'face',
      at: 0, priority: 15,
    }, { runWriter: false });
    runtime.submit({
      id: 'script-subtitle', owner: 'pet-script:a1', channel: 'subtitle', key: 'subtitle',
      at: 0, priority: 15,
    }, { runWriter: false });
    const coordinator = new InteractionIntentCoordinator({
      session: runtime, now: () => 1_000, createId: () => 'event-2',
    });
    const execute = vi.fn();
    const trace = coordinator.dispatch(tap, [
      { type: 'controller.playSquash', durationMs: 400 },
      { type: 'controller.tap' },
      { type: 'controller.flashExpression', tag: 'joy', durationMs: 1_200 },
      { type: 'subtitle.pick', pool: 'head-tap' },
    ], execute);
    expect(execute.mock.calls.map(([action]) => action.type)).toEqual([
      'controller.playSquash', 'controller.tap',
    ]);
    expect(trace.actions.map((item) => [item.type, item.status, item.reason])).toEqual([
      ['controller.playSquash', 'completed', undefined],
      ['controller.tap', 'completed', undefined],
      ['controller.flashExpression', 'rejected', 'resource-owned'],
      ['subtitle.pick', 'rejected', 'resource-owned'],
    ]);
    const claims = runtime.getSnapshot().claims;
    expect(claims.find((claim) => claim.key === 'face')?.owner).toBe('pet-script:a1');
    expect(claims.find((claim) => claim.key === 'subtitle')?.owner).toBe('pet-script:a1');
    expect(claims.find((claim) => claim.key === 'scale:pet')?.owner).toBe('pet-interaction:event-2');
    expect(claims.find((claim) => claim.key === 'body:upperBody')?.owner)
      .toBe('pet-interaction:event-2');
    coordinator.dispose();
  });

  it('同通道接管先释放旧 interaction claim，reset 只释放自身并保留其他 owner', () => {
    vi.useFakeTimers();
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    runtime.submit({
      id: 'script-subtitle', owner: 'pet-script:a1', channel: 'subtitle', key: 'subtitle',
      at: 0, priority: 15,
    }, { runWriter: false });
    let serial = 0;
    const coordinator = new InteractionIntentCoordinator({
      session: runtime, now: () => 1_000, createId: () => `ev-${++serial}`,
    });
    const execute = vi.fn();
    coordinator.dispatch(tap, [
      { type: 'controller.flashExpression', tag: 'joy', durationMs: 4_000 },
    ], execute, 'high');
    coordinator.dispatch(tap, [
      { type: 'controller.flashExpression', tag: 'surprise', durationMs: 1_000 },
    ], execute, 'high');
    const faceClaims = runtime.getSnapshot().claims.filter((claim) => claim.key === 'face');
    expect(faceClaims).toHaveLength(1);
    expect(faceClaims[0]?.owner).toBe('pet-interaction:ev-2');
    expect(runtime.getSnapshot().claims.map((claim) => claim.key).sort()).toEqual([
      'face', 'subtitle',
    ]);

    coordinator.reset();
    expect(runtime.getSnapshot().claims.map((claim) => claim.key)).toEqual(['subtitle']);
    expect(runtime.getSnapshot().claims[0]?.owner).toBe('pet-script:a1');
    expect(coordinator.snapshot().current).toEqual([]);
    coordinator.dispose();
  });

  it('cancelActive 释放当前互动 claims 与旧定时器，保留最近轨迹且不触碰其他 owner', () => {
    vi.useFakeTimers();
    const runtime = createPerformanceSessionRuntime({ scope: 'pet' });
    runtime.submit({
      id: 'script-subtitle', owner: 'pet-script:a1', channel: 'subtitle', key: 'subtitle',
      at: 0, priority: 15,
    }, { runWriter: false });
    let serial = 0;
    const coordinator = new InteractionIntentCoordinator({
      session: runtime, now: () => 1_000, createId: () => `ev-${++serial}`,
    });
    const execute = vi.fn();
    coordinator.dispatch(tap, [
      { type: 'controller.flashExpression', tag: 'joy', durationMs: 4_000 },
      { type: 'controller.tap' },
    ], execute, 'normal');
    expect(runtime.getSnapshot().claims.map((claim) => claim.key).sort()).toEqual([
      'body:upperBody', 'face', 'subtitle',
    ]);
    coordinator.cancelActive();
    expect(runtime.getSnapshot().claims.map((claim) => claim.key)).toEqual(['subtitle']);
    expect(coordinator.snapshot().current).toEqual([]);
    expect(coordinator.snapshot().recent).toHaveLength(1);

    coordinator.dispatch(tap, [
      { type: 'controller.flashExpression', tag: 'surprise', durationMs: 5_000 },
    ], execute, 'normal');
    expect(runtime.getSnapshot().claims.find((claim) => claim.key === 'face')?.owner)
      .toBe('pet-interaction:ev-2');
    vi.advanceTimersByTime(4_100);
    expect(runtime.getSnapshot().claims.find((claim) => claim.key === 'face')?.owner)
      .toBe('pet-interaction:ev-2');
    vi.advanceTimersByTime(1_000);
    expect(runtime.getSnapshot().claims.map((claim) => claim.key)).toEqual(['subtitle']);
    coordinator.dispose();
  });
});
