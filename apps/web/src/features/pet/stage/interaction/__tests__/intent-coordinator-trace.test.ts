import { describe, expect, it, vi } from 'vitest';
import type { InteractionAction, InteractionEvent } from '@wbfm/shared/schemas';
import { InteractionIntentCoordinator } from '../intent-coordinator';

const tap: InteractionEvent = { kind: 'touch', region: 'head', gesture: 'tap' };
const squash = (durationMs = 400): InteractionAction => ({ type: 'controller.playSquash', durationMs });

describe('InteractionIntentCoordinator（轨迹与路由）', () => {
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
