import { describe, expect, it } from 'vitest';
import type { PerformanceIntent } from '../intent';
import {
  checkSpatialMovementCallback,
  checkSpatialTargetCallback,
  createSpatialReceipt,
  rejectStaleSpatialCallback,
} from './spatial-policy';

const intent: PerformanceIntent = {
  intentId: 'intent-1', source: 'desktop', actorId: 'actor:xuetuan',
  activityId: 'activity-1', requestId: 'request-1', kind: 'spatial.move', payload: {},
  channels: ['window-bounds'], priority: 20, interruptPolicy: 'preempt',
  generation: 3, createdAt: 1000, targetId: 'target-1', observationGeneration: 4,
  movementId: 'roam-2', windowGeneration: 3,
};

describe('U4-1 空间目标回调代际判伪', () => {
  it('当前目标同 targetId+observationGeneration 才接受；旧代际/换目标/清除后拒绝', () => {
    const current = { targetId: 'target-1', observationGeneration: 4, expiresAt: 5000 };
    expect(checkSpatialTargetCallback(current, current, 1200)).toEqual({ accepted: true });
    expect(checkSpatialTargetCallback({ ...current, observationGeneration: 3 }, current, 1200))
      .toEqual({ accepted: false, reason: 'stale-target-generation' });
    expect(checkSpatialTargetCallback({ ...current, targetId: 'target-2' }, current, 1200))
      .toEqual({ accepted: false, reason: 'target-mismatch' });
    expect(checkSpatialTargetCallback(current, null, 1200))
      .toEqual({ accepted: false, reason: 'target-mismatch' });
    expect(checkSpatialTargetCallback(current, current, 5000))
      .toEqual({ accepted: false, reason: 'target-expired' });
    expect(checkSpatialTargetCallback({ ...current, expiresAt: 1000 }, current, 1200))
      .toEqual({ accepted: false, reason: 'target-expired' });
    expect(checkSpatialTargetCallback({ ...current, observationGeneration: -1 }, current, 1200))
      .toEqual({ accepted: false, reason: 'target-mismatch' });
  });
});

describe('U4-1 窗口移动回调代际判伪', () => {
  const active = { movementId: 'roam-2', windowGeneration: 3 };

  it('go 时只有当前 movementId/windowGeneration 可回调；旧 movement 不能停新移动', () => {
    expect(checkSpatialMovementCallback(active, active, 3)).toEqual({ accepted: true });
    expect(checkSpatialMovementCallback({ ...active, movementId: 'roam-1' }, active, 3))
      .toEqual({ accepted: false, reason: 'stale-movement' });
    expect(checkSpatialMovementCallback({ ...active, windowGeneration: 2 }, active, 3))
      .toEqual({ accepted: false, reason: 'stale-window-generation' });
    expect(checkSpatialMovementCallback(active, null, 3))
      .toEqual({ accepted: false, reason: 'no-active-movement' });
    expect(checkSpatialMovementCallback({ ...active, movementId: ' ' }, active, 3))
      .toEqual({ accepted: false, reason: 'stale-movement' });
  });

  it('旧/过期回调统一产出 rejected 回执，保留 intent/activity/request/generation', () => {
    const check = checkSpatialMovementCallback({ ...active, movementId: 'roam-1' }, active, 3);
    expect(check.accepted).toBe(false);
    if (check.accepted) throw new Error('expected rejection');
    const receipt = rejectStaleSpatialCallback(intent, check, 1300);
    expect(receipt).toEqual({
      intentId: 'intent-1', activityId: 'activity-1', requestId: 'request-1',
      status: 'rejected', reason: 'stale-movement', finishedAt: 1300, generation: 3,
    });
    expect(createSpatialReceipt(intent, 'accepted', { startedAt: 1100 })).toEqual({
      intentId: 'intent-1', activityId: 'activity-1', requestId: 'request-1',
      status: 'accepted', startedAt: 1100, generation: 3,
    });
  });
});
