import { afterEach, describe, expect, it, vi } from 'vitest';
import type { InteractionAction, InteractionEvent } from '@wbfm/shared/schemas';
import { createPerformanceSessionRuntime } from '@/features/stage/session';
import { InteractionIntentCoordinator } from './intent-coordinator';

const tap: InteractionEvent = { kind: 'touch', region: 'head', gesture: 'tap' };
const squash = (durationMs = 400): InteractionAction => ({ type: 'controller.playSquash', durationMs });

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

  it('同一次触摸共享 event/activity，子 Intent 保留顺序、通道、TTL 且不记录台词', () => {
    const coordinator = new InteractionIntentCoordinator({ now: () => 1_000, createId: () => 'root-1' });
    const execute = vi.fn();
    const actions: InteractionAction[] = [
      { type: 'interaction.start', kind: 'head-touch' },
      { type: 'controller.tap' },
      { type: 'controller.flashExpression', tag: 'joy', durationMs: 2600 },
      { type: 'subtitle.show', i18nKey: 'emotion.touch.blush0', durationMs: 1200 },
    ];
    const trace = coordinator.dispatch(tap, actions, execute);
    expect(execute.mock.calls.map(([action]) => action.type)).toEqual(actions.map((action) => action.type));
    expect(trace).toMatchObject({
      intentId: 'root-1', activityId: 'root-1', source: 'touch',
      event: 'touch:head:tap', route: 'resolver', generation: 0,
    });
    expect(trace.actions.map((item) => [item.index, item.status, item.intentId])).toEqual([
      [0, 'lifecycle', null],
      [1, 'completed', 'root-1:action:1'],
      [2, 'completed', 'root-1:action:2'],
      [3, 'completed', 'root-1:action:3'],
    ]);
    expect(trace.actions[1]).toMatchObject({ channels: ['body'], priority: 12, ttlMs: 900 });
    expect(trace.actions[2]).toMatchObject({ channels: ['face'], ttlMs: 2600 });
    expect(JSON.stringify(trace)).not.toContain('blush0');
    expect(JSON.stringify(trace)).not.toContain('joy');
  });

  it('高优先级 scale 在 TTL 内拒绝低优先级，过期后恢复；新 ID 同优先级仍可接管', () => {
    let now = 0;
    let serial = 0;
    const coordinator = new InteractionIntentCoordinator({ now: () => now, createId: () => `e-${++serial}` });
    const execute = vi.fn();
    coordinator.dispatch(tap, [squash(400)], execute, 'high');
    now = 100;
    const blocked = coordinator.dispatch(tap, [squash(400)], execute, 'low');
    expect(blocked.actions[0]).toMatchObject({ status: 'rejected', reason: 'channel-busy' });
    expect(execute).toHaveBeenCalledTimes(1);

    now = 401;
    const expired = coordinator.dispatch(tap, [squash(400)], execute, 'low');
    expect(expired.actions[0]?.status).toBe('completed');
    expect(execute).toHaveBeenCalledTimes(2);

    const same = coordinator.dispatch(tap, [squash(400)], execute, 'low');
    expect(same.intentId).not.toBe(expired.intentId);
    expect(same.actions[0]?.status).toBe('completed');
    expect(execute).toHaveBeenCalledTimes(3);
  });

  it('face/subtitle 同通道按 chain priority 抢占，body 等其他通道仍并行', () => {
    let now = 0;
    const coordinator = new InteractionIntentCoordinator({ now: () => now, createId: (() => {
      let id = 0; return () => `face-${++id}`;
    })() });
    const execute = vi.fn();
    const expression: InteractionAction = { type: 'controller.flashExpression', tag: 'joy', durationMs: 4000 };
    coordinator.dispatch(tap, [expression, { type: 'controller.tap' }], execute, 'high');
    now = 901; // body 的 900ms TTL 已过，face 的 4s TTL 仍有效。
    const blocked = coordinator.dispatch(tap, [expression, { type: 'controller.tap' }], execute, 'normal');
    expect(blocked.actions[0]).toMatchObject({ status: 'rejected', reason: 'channel-busy' });
    expect(blocked.actions[1]?.status).toBe('completed');
    expect(execute).toHaveBeenCalledTimes(3); // high expression + body；normal body，face 被拒
  });

  it('body 与 face/subtitle 可并行，director 路由不重复产生 resolver 动作', () => {
    const coordinator = new InteractionIntentCoordinator({ now: () => 10, createId: () => 'e1' });
    const execute = vi.fn();
    coordinator.dispatch(tap, [
      { type: 'controller.tap' },
      { type: 'controller.flashExpression', tag: 'joy', durationMs: 1000 },
      { type: 'subtitle.pick', pool: 'head-tap' },
    ], execute);
    expect(execute).toHaveBeenCalledTimes(3);
    expect(coordinator.snapshot().current.map((item) => item.channel).sort()).toEqual(['body', 'face', 'subtitle']);

    const director = coordinator.recordDirector({ kind: 'system', signal: 'voice-start' });
    expect(director).toMatchObject({ route: 'director', source: 'system', event: 'system:voice-start', actions: [] });
  });

  it('resetVoice 只结束异常会话轮次，不影响 current 通道记录', () => {
    const coordinator = new InteractionIntentCoordinator({ now: () => 10, createId: () => 'e' });
    const start = { kind: 'system', signal: 'voice-start' } as const;
    expect(coordinator.shouldProcess(start)).toBe(true);
    expect(coordinator.shouldProcess(start)).toBe(false);
    coordinator.resetVoice();
    expect(coordinator.shouldProcess(start)).toBe(true);
  });

  it('conversation 复位保留 ended 墓碑：迟到同轮 end 被抑制，下一轮 start 可处理', () => {
    const coordinator = new InteractionIntentCoordinator({ now: () => 10, createId: () => 'e' });
    const start = { kind: 'system', signal: 'voice-start' } as const;
    const end = { kind: 'system', signal: 'voice-end' } as const;
    expect(coordinator.shouldProcess(start)).toBe(true);
    expect(coordinator.shouldProcess(end)).toBe(true);
    coordinator.resetVoice();
    expect(coordinator.shouldProcess(end)).toBe(false);
    expect(coordinator.shouldProcess(start)).toBe(true);
  });

  it('availability 按来源独立去重进入/恢复；reset 后允许当前状态重新上报', () => {
    const coordinator = new InteractionIntentCoordinator({ now: () => 10, createId: () => 'e' });
    const sleepOn = { kind: 'availability', source: 'sleep', active: true } as const;
    const sleepOff = { ...sleepOn, active: false };
    const dndOn = { ...sleepOn, source: 'dnd' } as const;
    expect(coordinator.shouldProcess(sleepOn)).toBe(true);
    expect(coordinator.shouldProcess(sleepOn)).toBe(false);
    expect(coordinator.shouldProcess(dndOn)).toBe(true);
    expect(coordinator.shouldProcess(sleepOff)).toBe(true);
    expect(coordinator.shouldProcess(sleepOff)).toBe(false);
    coordinator.reset();
    expect(coordinator.shouldProcess(sleepOn)).toBe(true);
  });

  it('reset 清空当前记录并推进 generation；recent 有界且快照与后续修改隔离', () => {
    const coordinator = new InteractionIntentCoordinator({
      now: () => 10, createId: () => 'e', recentLimit: 2,
    });
    for (let i = 0; i < 3; i += 1) coordinator.recordDirector(tap);
    expect(coordinator.snapshot().recent).toHaveLength(2);
    const snapshot = coordinator.snapshot();
    snapshot.recent[0]!.event = 'mutated';
    expect(coordinator.snapshot().recent[0]?.event).not.toBe('mutated');
    coordinator.reset();
    expect(coordinator.snapshot()).toMatchObject({ generation: 1, current: [] });
  });
});
