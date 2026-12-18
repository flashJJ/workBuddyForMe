import { describe, expect, it } from 'vitest';
import type { SpatialTarget } from '../../media/spatial/target';
import { PERFORMANCE_PRIORITY } from '../intent';
import {
  ApproachController, type ApproachBeginInput, type ApproachDecision, type ApproachWindowPosition,
} from './approach-controller';
import { SPATIAL_MOVE_PRIORITY } from './spatial-types';

const display = {
  displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5,
  workAreaDip: { x: 0, y: 0, width: 1920, height: 1040 },
};
const petSize = { width: 271, height: 480 };
const baseApproach = { display, petSize, roamingAllowed: true };
const context = {
  intentId: 'intent-1', actorId: 'actor:xuetuan', activityId: 'activity-1',
  generation: 3, createdAt: 1000, now: 1200,
};
const movement = { movementId: 'roam-1', windowGeneration: 3 };
const identity = { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: 'window/button' };
const rect = {
  space: 'dipGlobal' as const, x: 600, y: 300, width: 120, height: 80,
  displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1000,
};

function makeTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1', observationGeneration: 4, providerIdentity: identity,
    kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
    targetRect: { ...rect }, approachAnchor: null, observedAt: 1000, expiresAt: 5000, ...overrides,
  };
}

const target = makeTarget();

function begin(controller: ApproachController, overrides: Partial<ApproachBeginInput> = {}): ApproachDecision {
  return controller.begin({ target, approach: baseApproach, context, movement, ...overrides });
}

function matchingPosition(decision: { plan: ApproachDecision['plan'] }): ApproachWindowPosition {
  const plan = decision.plan;
  if (!plan || plan.status !== 'reachable' || !plan.anchor) throw new Error('expected reachable plan');
  const { anchor } = plan;
  return {
    x: anchor.x - petSize.width / 2, y: anchor.y - petSize.height,
    width: petSize.width, height: petSize.height,
    displayId: anchor.displayId, geometryVersion: anchor.geometryVersion,
  };
}

function kinds(decision: { intents: readonly { kind: string }[] }): string[] {
  return decision.intents.map((intent) => intent.kind);
}

describe('v7.9 ApproachController go/no-go 与代际绑定', () => {
  it('go 且可达：gaze+window-bounds 携带 movementId/windowGeneration/observationGeneration 且同活动绑定', () => {
    const controller = new ApproachController();
    const decision = begin(controller);
    expect(decision).toMatchObject({ outcome: 'approach', accepted: true, phase: 'approaching', epoch: 1, sessionId: 'target-1@4:s1' });
    expect(kinds(decision)).toEqual(['spatial.gaze', 'spatial.move']);
    const [gaze, move] = decision.intents;
    expect(gaze).toMatchObject({ channels: ['gaze'], activityId: 'activity-1:s1', targetId: 'target-1', observationGeneration: 4, priority: PERFORMANCE_PRIORITY.idle });
    expect(move).toMatchObject({ channels: ['window-bounds'], activityId: gaze!.activityId, targetId: 'target-1', observationGeneration: 4, movementId: 'roam-1:s1', windowGeneration: 3, priority: SPATIAL_MOVE_PRIORITY.roam });
    expect(move!.payload).toMatchObject({ movementKind: 'window-bounds', anchor: { space: 'dipGlobal', displayId: 'd1', geometryVersion: 7 } });
    expect(move!.channels).not.toContain('root-local');
    expect(controller.snapshot()).toMatchObject({ phase: 'approaching', epoch: 1, stopReason: null });
  });

  it('no-go：移动请求为 0，只产生原地 gaze；到达回调无活动移动被拒绝', () => {
    const controller = new ApproachController();
    const decision = begin(controller, { approach: { ...baseApproach, roamingAllowed: false } });
    expect(decision).toMatchObject({ outcome: 'look', phase: 'looking', reason: 'roaming-disabled' });
    expect(kinds(decision)).toEqual(['spatial.gaze']);
    expect(decision.intents.some((intent) => intent.channels.includes('window-bounds'))).toBe(false);
    expect(decision.warnings).toContain('movement-not-requested:roaming-disabled');
    expect(decision.plan?.status).toBe('look_in_place');
    expect(controller.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3 }, 1300))
      .toMatchObject({ outcome: 'rejected', reason: 'no-active-movement' });
  });

  it('歧义/低置信/不可达/过期/几何不一致：不生成移动，过期 fail-closed 为 0 意图', () => {
    const ambiguous = begin(new ApproachController(), { target: makeTarget({ verificationState: 'needs_confirmation', actionable: false }) });
    expect(ambiguous).toMatchObject({ outcome: 'look', reason: 'target-ambiguous' });
    expect(kinds(ambiguous)).toEqual(['spatial.gaze']);
    expect(ambiguous.intents.some((intent) => intent.channels.includes('window-bounds'))).toBe(false);

    const low = begin(new ApproachController(), { target: makeTarget({ confidence: 0.4 }) });
    expect(low.reason).toBe('target-ambiguous');

    const unverified = begin(new ApproachController(), { target: makeTarget({ verificationState: 'unverified', actionable: false }) });
    expect(unverified).toMatchObject({ outcome: 'look', reason: 'target-unverified' });
    expect(kinds(unverified)).toEqual(['spatial.gaze']);

    const wrongGeometry = begin(new ApproachController(), { target: makeTarget({ targetRect: { ...rect, geometryVersion: 6 } }) });
    expect(wrongGeometry).toMatchObject({ outcome: 'look', phase: 'looking', reason: 'target-unverified' });
    expect(wrongGeometry.intents).toEqual([]);

    const noChannel = begin(new ApproachController(), { approach: { ...baseApproach, petSize: { width: 271, height: 1040 } } });
    expect(noChannel).toMatchObject({ outcome: 'look', reason: 'no-safe-channel' });
    expect(kinds(noChannel)).toEqual(['spatial.gaze']);

    const expired = begin(new ApproachController(), { target: makeTarget({ expiresAt: 1100 }) });
    expect(expired).toMatchObject({ outcome: 'rejected', accepted: false, reason: 'target-expired', intents: [] });
  });

  it('非法输入 fail-closed：无效 target/context/approach/movement 不产生任何意图或会话', () => {
    const controller = new ApproachController();
    expect(begin(controller, { target: { bad: true } }))
      .toMatchObject({ outcome: 'rejected', accepted: false, reason: 'invalid-target', intents: [] });
    expect(begin(controller, { context: { ...context, intentId: ' ' } }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-context', intents: [] });
    expect(begin(controller, { movement: { movementId: ' ', windowGeneration: 3 } }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-movement-context', intents: [] });
    expect(begin(controller, { movement: { movementId: 'roam-1', windowGeneration: -1 } }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-movement-context' });
    expect(begin(controller, { approach: { ...baseApproach, petSize: { width: 0, height: 480 } } }))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-approach-options', intents: [] });
    expect(controller.snapshot()).toMatchObject({ sessionId: null, target: null, intents: [] });
  });
});

describe('v7.9 ApproachController 到达校验与降级', () => {
  it('到达先验 movement/target 代际；匹配 plan 且位置一致才进入指示，旧回调不生效', () => {
    const controller = new ApproachController();
    const started = begin(controller);
    const position = matchingPosition(started);
    expect(controller.onArrival({ movementId: 'old-move', windowGeneration: 3 }, 1300))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-movement' });
    expect(controller.onArrival({ movementId: 'roam-1:s1', windowGeneration: 2 }, 1300))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-window-generation' });
    expect(controller.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3, observationGeneration: 3 }, 1300)).toMatchObject({ outcome: 'rejected', reason: 'stale-target-generation' });
    expect(controller.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3, position: { ...position, x: Number.NaN } }, 1300)).toMatchObject({ outcome: 'rejected', reason: 'invalid-position' });
    expect(controller.snapshot().phase).toBe('approaching');
    expect(controller.confirmArrival(position, { now: 1300 }))
      .toMatchObject({ outcome: 'rejected', reason: 'arrival-not-signaled' });

    const arrived = controller.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3, targetId: 'target-1', observationGeneration: 4 }, 1300);
    expect(arrived).toMatchObject({ outcome: 'arrived', phase: 'arrived', indication: null, intents: [] });
    expect(controller.confirmArrival(null, { now: 1300 })).toMatchObject({ outcome: 'rejected', reason: 'position-missing' });
    const indicated = controller.confirmArrival(position, { now: 1300, correlation: { sessionId: arrived.sessionId!, epoch: arrived.epoch } });
    expect(indicated).toMatchObject({ outcome: 'indicate', phase: 'indicating', reason: 'arrival-confirmed' });
    expect(indicated.indication).toMatchObject({ targetId: 'target-1', observationGeneration: 4, sessionId: 'target-1@4:s1', activityId: 'activity-1:s1', anchor: { space: 'dipGlobal', displayId: 'd1', geometryVersion: 7 } });
    expect(kinds(indicated)).toEqual(['spatial.gaze']);
    expect(indicated.intents.some((intent) => intent.channels.includes('window-bounds'))).toBe(false);
    expect(controller.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3 }, 1350))
      .toMatchObject({ outcome: 'rejected', reason: 'arrival-already-handled' });
  });

  it('实际位置与计划不一致：onArrival/confirmArrival/onPosition 均降级 look_in_place，不假装到达', () => {
    const first = new ApproachController();
    const started = begin(first);
    const off = { ...matchingPosition(started), x: matchingPosition(started).x + 160 };
    const degraded = first.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3, position: off }, 1300);
    expect(degraded).toMatchObject({ outcome: 'look', phase: 'looking', reason: 'position-mismatch', indication: null });
    expect(kinds(degraded)).toEqual(['spatial.gaze']);
    expect(degraded.intents.some((intent) => intent.channels.includes('window-bounds'))).toBe(false);
    expect(first.confirmArrival(matchingPosition(started), { now: 1300 }))
      .toMatchObject({ outcome: 'rejected', reason: 'arrival-not-signaled' });

    const second = new ApproachController();
    const started2 = begin(second);
    second.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3 }, 1300);
    expect(second.confirmArrival({ ...matchingPosition(started2), displayId: 'd2' }, { now: 1300 }))
      .toMatchObject({ outcome: 'look', phase: 'looking', reason: 'position-mismatch', indication: null });

    const third = new ApproachController();
    const started3 = begin(third);
    const pos3 = matchingPosition(started3);
    third.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3 }, 1300);
    expect(third.confirmArrival(pos3, { now: 1300 }).phase).toBe('indicating');
    expect(third.onPosition({ ...pos3, y: pos3.y + 240 }, { now: 1350 }))
      .toMatchObject({ outcome: 'look', phase: 'looking', reason: 'position-mismatch', indication: null });
    expect(third.snapshot()).toMatchObject({ phase: 'looking', indication: null });
  });
});

describe('v7.9 ApproachController 目标更新与生命周期清理', () => {
  it('目标更新/reobserve 新代际失效旧 session；旧到达/旧 Promise 回调与旧观察不能驱动新活动', () => {
    const controller = new ApproachController();
    const first = begin(controller);
    const updated = controller.onTarget(
      makeTarget({ observationGeneration: 5, targetRect: { ...rect, x: 500 } }), 1400,
    );
    expect(updated).toMatchObject({ outcome: 'approach', accepted: true, epoch: 2, sessionId: 'target-1@5:s2', activityId: 'activity-1:s2' });
    const oldMove = first.intents.find((intent) => intent.kind === 'spatial.move')!;
    const newMove = updated.intents.find((intent) => intent.kind === 'spatial.move')!;
    expect(newMove.movementId).toBe('roam-1:s2');
    expect(newMove.movementId).not.toBe(oldMove.movementId);
    expect(newMove).toMatchObject({ targetId: 'target-1', observationGeneration: 5 });
    expect(controller.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3 }, 1450))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-movement' });
    expect(controller.onTarget(makeTarget({ observationGeneration: 4 }), 1450))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-target-generation' });
    expect(controller.onTarget({ bad: true }, 1450))
      .toMatchObject({ outcome: 'rejected', reason: 'invalid-target' });
    expect(controller.snapshot()).toMatchObject({ epoch: 2, phase: 'approaching' });

    controller.onArrival({ movementId: 'roam-1:s2', windowGeneration: 3 }, 1500);
    expect(controller.confirmArrival(matchingPosition(updated), {
      now: 1500, correlation: { sessionId: first.sessionId!, epoch: first.epoch },
    })).toMatchObject({ outcome: 'rejected', reason: 'stale-session' });
    expect(controller.snapshot().phase).toBe('arrived');
    expect(controller.reobserve(makeTarget({ observationGeneration: 5 }), 1550))
      .toMatchObject({ outcome: 'rejected', reason: 'stale-target-generation' });
    expect(controller.reobserve(makeTarget({ targetId: 'target-2', observationGeneration: 6 }), 1550))
      .toMatchObject({ outcome: 'rejected', reason: 'target-mismatch' });
    expect(controller.reobserve(
      makeTarget({ observationGeneration: 6, targetRect: { ...rect, x: 610 } }), 1550,
    )).toMatchObject({ outcome: 'approach', epoch: 3, observationGeneration: 6 });
  });

  it('同 targetId 身份冲突、窗口关闭代际与过期目标不会残留回调', () => {
    const controller = new ApproachController();
    begin(controller);
    expect(controller.onTarget(makeTarget({
      observationGeneration: 5,
      providerIdentity: { provider: 'uia', windowHandle: '0xB', processId: 42, uiaPath: 'window/button' },
    }), 1300)).toMatchObject({ outcome: 'rejected', reason: 'identity-conflict' });
    expect(controller.onWindowClosed(2)).toMatchObject({ outcome: 'rejected', reason: 'stale-window-generation' });
    expect(controller.snapshot().phase).toBe('approaching');
    expect(controller.onWindowClosed(3)).toMatchObject({ outcome: 'stopped', reason: 'window-closed' });
    expect(controller.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3 }, 1300))
      .toMatchObject({ outcome: 'rejected', reason: 'no-active-session' });

    const expiring = new ApproachController();
    begin(expiring);
    expect(expiring.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3 }, 5000))
      .toMatchObject({ outcome: 'stopped', reason: 'target-expired', intents: [] });
    expect(expiring.snapshot()).toMatchObject({ phase: 'stopped', target: null, indication: null });
    expect(expiring.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3 }, 5001))
      .toMatchObject({ outcome: 'rejected', reason: 'no-active-session' });
  });

  it('取消/暂停（锁屏、会议、隐私）/用户接管后清空目标、指示与回调', () => {
    const actions: Array<[string, (controller: ApproachController) => ApproachDecision]> = [
      ['user-cancel', (controller) => controller.cancel(' user-cancel ')],
      ['locked', (controller) => controller.pause('locked')],
      ['meeting', (controller) => controller.pause('meeting')],
      ['privacy', (controller) => controller.pause('privacy')],
      ['user-takeover', (controller) => controller.onUserTakeover()],
      ['window-closed', (controller) => controller.onWindowClosed(3)],
    ];
    for (const [reason, stop] of actions) {
      const controller = new ApproachController();
      const started = begin(controller);
      expect(stop(controller)).toMatchObject({ outcome: 'stopped', accepted: true, phase: 'stopped', reason, intents: [] });
      expect(controller.snapshot()).toMatchObject({ phase: 'stopped', sessionId: null, target: null, indication: null, intents: [], stopReason: reason });
      expect(controller.onArrival({ movementId: 'roam-1:s1', windowGeneration: 3 }, 1300))
        .toMatchObject({ outcome: 'rejected', reason: 'no-active-session' });
      expect(controller.confirmArrival(matchingPosition(started), { now: 1300 }))
        .toMatchObject({ outcome: 'rejected', reason: 'no-active-session' });
    }
  });

  it('快照与决策返回克隆；外部篡改输入/快照不影响内部状态', () => {
    const mutableTarget = makeTarget();
    const mutableApproach = {
      ...baseApproach, display: { ...display, workAreaDip: { ...display.workAreaDip } },
      petSize: { ...petSize },
    };
    const controller = new ApproachController();
    const started = controller.begin({ target: mutableTarget, approach: mutableApproach, context, movement });
    (mutableTarget.targetRect as { x: number }).x = 0;
    mutableApproach.petSize.width = 1;
    const snapshot = controller.snapshot();
    expect(snapshot).toMatchObject({ phase: 'approaching', target: { targetId: 'target-1', targetRect: { x: 600 } }, plan: { status: 'reachable' } });
    expect(snapshot.lastPosition).toBeNull();
    (snapshot.target as { targetId: string }).targetId = 'hacked';
    (snapshot.plan as { anchor: { x: number } }).anchor.x = -1;
    (snapshot.intents as unknown as Array<{ kind: string }>)[0]!.kind = 'hacked';
    (started.intents as unknown as Array<{ kind: string }>)[0]!.kind = 'hacked';
    const again = controller.snapshot();
    expect(again.target?.targetId).toBe('target-1');
    expect(again.plan).toMatchObject({ status: 'reachable', anchor: { displayId: 'd1' } });
    expect(kinds(again)).toEqual(['spatial.gaze', 'spatial.move']);
    const position = matchingPosition(again);
    expect(controller.onPosition(position, { now: 1300 })).toMatchObject({ outcome: 'recorded', intents: [] });
    expect(controller.snapshot().lastPosition).toEqual(position);
  });
});
