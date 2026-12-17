import { describe, expect, it } from 'vitest';
import type { AttentionTarget } from '../../media/spatial/attention';
import type { AnchorDisplay, ApproachPlan } from '../../media/spatial/approach-anchor';
import { resolveApproachAnchor } from '../../media/spatial/approach-anchor';
import type { SpatialTarget } from '../../media/spatial/target';
import { PERFORMANCE_PRIORITY } from '../intent';
import { cancelMatchesIntent } from '../policy';
import { SPATIAL_MOVE_PRIORITY } from './spatial-types';
import {
  adaptAttentionTargetToIntent,
  adaptSpatialTargetToIntent,
  adaptWindowMovementToIntent,
} from './spatial-intents';
import {
  adaptApproachPlanToIntents,
  adaptSpatialTargetToIntents,
} from './spatial-approach';

const display: AnchorDisplay = {
  displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5,
  workAreaDip: { x: 0, y: 0, width: 1920, height: 1040 },
};
const petSize = { width: 271, height: 480 };
const ctx = {
  intentId: 'intent-1', actorId: 'actor:xuetuan', sceneId: 'scene-1', runId: 'run-1',
  requestId: 'request-1', activityId: 'activity-1', generation: 3, createdAt: 1000, now: 1200,
};

const spatialTarget: SpatialTarget = {
  targetId: 'target-1',
  observationGeneration: 4,
  providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
  kind: 'button',
  verificationState: 'verified',
  actionable: true,
  confidence: 0.95,
  targetRect: {
    space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
    displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1000,
  },
  approachAnchor: null,
  observedAt: 1000,
  expiresAt: 5000,
};

const yawAttention: AttentionTarget = {
  attentionId: 'att-1', generation: 5, source: 'user',
  kind: 'yaw', yaw: 0.4, observedAt: 1000, expiresAt: 5000,
};

describe('U4-1 AttentionTarget 适配为统一 Intent', () => {
  it('只进入 gaze，不推导 focus/speaker/speech，并保留来源优先级/TTL/attentionId', () => {
    const intent = adaptAttentionTargetToIntent(yawAttention, ctx)!;
    expect(intent).toMatchObject({
      intentId: 'intent-1', kind: 'spatial.attention', source: 'touch',
      actorId: 'actor:xuetuan', activityId: 'activity-1', channels: ['gaze'],
      priority: 50, interruptPolicy: 'preempt', ttlMs: 4000,
      generation: 5, attentionId: 'att-1',
    });
    expect(intent.payload).toMatchObject({ kind: 'yaw', yaw: 0.4 });
    for (const forbidden of ['face', 'body', 'subtitle', 'camera', 'root-local', 'window-bounds']) {
      expect(intent.channels).not.toContain(forbidden);
    }
  });

  it('屏幕目标沿用 attention 优先级次序；持久隐私/睡眠无 TTL 也允许', () => {
    const point: AttentionTarget = {
      attentionId: 'att-point', generation: 5, source: 'environment', kind: 'screen-point',
      point: {
        space: 'dipGlobal', x: 10, y: 20, displayId: 'd1',
        scaleFactor: 1.5, geometryVersion: 7, observedAt: 1000,
      },
      observedAt: 1000, expiresAt: 5000,
    };
    expect(adaptAttentionTargetToIntent(point, ctx)).toMatchObject({
      channels: ['gaze'], source: 'system', priority: 10, ttlMs: 4000,
    });
    const privacy: AttentionTarget = {
      attentionId: 'att-privacy', generation: 1, source: 'privacy', kind: 'yaw', yaw: 0,
      observedAt: 1000, expiresAt: null,
    };
    const persistent = adaptAttentionTargetToIntent(privacy, ctx)!;
    expect(persistent.ttlMs).toBeUndefined();
    expect(persistent.priority).toBe(100);
    expect(persistent.source).toBe('system');
  });

  it('过期、非法或无效上下文 fail-closed 返回 null', () => {
    expect(adaptAttentionTargetToIntent(yawAttention, { ...ctx, now: 5000 })).toBeNull();
    expect(adaptAttentionTargetToIntent({ ...yawAttention, yaw: Number.NaN }, ctx)).toBeNull();
    expect(adaptAttentionTargetToIntent(yawAttention, { ...ctx, generation: -1 })).toBeNull();
  });
});

describe('U4-1 SpatialTarget / approachAnchor 适配', () => {
  it('SpatialTarget 只产生 gaze，payload 不携带可信 observationGeneration', () => {
    const intent = adaptSpatialTargetToIntent(spatialTarget, ctx)!;
    expect(intent).toMatchObject({
      kind: 'spatial.gaze', channels: ['gaze'], source: 'desktop',
      targetId: 'target-1', observationGeneration: 4, ttlMs: 4000,
      priority: PERFORMANCE_PRIORITY.idle, interruptPolicy: 'preempt', generation: 3,
    });
    expect(intent.payload).not.toHaveProperty('observationGeneration');
    expect(intent.channels).not.toContain('window-bounds');
    expect(adaptSpatialTargetToIntent(spatialTarget, { ...ctx, now: 5000 })).toBeNull();
    expect(adaptSpatialTargetToIntent({ ...spatialTarget, targetRect: null }, ctx)).toBeNull();
  });

  it('v7.8 no-go（roamingAllowed=false）只出 gaze，不生成 window-bounds/root-local', () => {
    const plan = resolveApproachAnchor(spatialTarget, { display, petSize, roamingAllowed: false, now: 1200 });
    expect(plan.status).toBe('look_in_place');
    const bundle = adaptSpatialTargetToIntents(spatialTarget, {
      ...ctx, approach: { display, petSize, roamingAllowed: false },
      movementId: 'roam-no-go', windowGeneration: 3,
    });
    expect(bundle.intents).toHaveLength(1);
    expect(bundle.intents[0]).toMatchObject({ kind: 'spatial.gaze', channels: ['gaze'] });
    expect(bundle.intents.some((intent) => intent.channels.includes('window-bounds'))).toBe(false);
    expect(bundle.intents.some((intent) => intent.channels.includes('root-local'))).toBe(false);
    expect(bundle.warnings).toContain('movement-not-requested:roaming-disabled');
  });

  it('go 且可达时同时生成 gaze+window-bounds 子意图，绑定同一 activity/target 代际', () => {
    const plan = resolveApproachAnchor(spatialTarget, { display, petSize, roamingAllowed: true, now: 1200 });
    expect(plan.status).toBe('reachable');
    const bundle = adaptSpatialTargetToIntents(spatialTarget, {
      ...ctx, approach: { display, petSize, roamingAllowed: true },
      movementId: 'roam-1', windowGeneration: 3,
    });
    expect(bundle.warnings).toEqual([]);
    expect(bundle.intents).toHaveLength(2);
    const [gaze, move] = bundle.intents;
    expect(gaze).toMatchObject({
      intentId: 'intent-1', kind: 'spatial.gaze', channels: ['gaze'], activityId: 'activity-1',
      targetId: 'target-1', observationGeneration: 4, ttlMs: 4000, generation: 3,
    });
    expect(move).toMatchObject({
      intentId: 'intent-1:move', kind: 'spatial.move', channels: ['window-bounds'],
      activityId: 'activity-1', targetId: 'target-1', observationGeneration: 4,
      movementId: 'roam-1', windowGeneration: 3,
      priority: SPATIAL_MOVE_PRIORITY.roam, interruptPolicy: 'preempt', ttlMs: 4000, generation: 3,
    });
    expect(move!.payload).toMatchObject({
      movementKind: 'window-bounds',
      anchor: { space: 'dipGlobal', displayId: 'd1', geometryVersion: 7 },
    });
    expect(move!.channels).not.toContain('root-local');
  });

  it('目标歧义/未确认只出 gaze 不移动；reachable 缺少 movementId 时 fail-closed', () => {
    const ambiguous: SpatialTarget = {
      ...spatialTarget, verificationState: 'needs_confirmation', actionable: false,
    };
    const bundle = adaptSpatialTargetToIntents(ambiguous, {
      ...ctx, approach: { display, petSize, roamingAllowed: true },
      movementId: 'roam-2', windowGeneration: 3,
    });
    expect(bundle.intents.map((intent) => intent.kind)).toEqual(['spatial.gaze']);
    expect(bundle.warnings).toContain('movement-not-requested:target-ambiguous');

    const reachable = resolveApproachAnchor(spatialTarget, { display, petSize, roamingAllowed: true, now: 1200 });
    const missing = adaptApproachPlanToIntents(reachable, {
      ...ctx, targetId: 'target-1', observationGeneration: 4, windowGeneration: 3,
    });
    expect(missing.intents.map((intent) => intent.kind)).toEqual(['spatial.gaze']);
    expect(missing.warnings).toContain('movement-context-missing');
  });

  it('活动取消树可同时取消子意图，旧 generation 取消不能波及新代际', () => {
    const bundle = adaptSpatialTargetToIntents(spatialTarget, {
      ...ctx, approach: { display, petSize, roamingAllowed: true },
      movementId: 'roam-1', windowGeneration: 3,
    });
    expect(bundle.intents).toHaveLength(2);
    const cancel = { scope: 'activity' as const, id: 'activity-1', generation: 3, reason: 'user-takeover' };
    expect(bundle.intents.every((intent) => cancelMatchesIntent(cancel, intent))).toBe(true);
    const oldCancel = { ...cancel, generation: 2 };
    expect(bundle.intents.some((intent) => cancelMatchesIntent(oldCancel, intent))).toBe(false);
    expect(cancelMatchesIntent({ scope: 'intent', id: 'intent-1:move', reason: 'x' }, bundle.intents[0]!))
      .toBe(false);
    expect(cancelMatchesIntent({ scope: 'intent', id: 'intent-1:move', reason: 'x' }, bundle.intents[1]!))
      .toBe(true);
  });
});

describe('U4-1 movementId / 直接移动适配', () => {
  it('movementId 映射为 window-bounds，优先级与 v7.8 一致，保留 target 关联并剥离可信字段', () => {
    const input = {
      movementId: 'roam-9', windowGeneration: 3, source: 'drag' as const,
      targetId: 'target-1', observationGeneration: 4, speedDip: 80,
      approachAnchor: {
        x: 120, y: 700, space: 'dipGlobal' as const, displayId: 'd1',
        scaleFactor: 1.5, geometryVersion: 7, observedAt: 1000,
      },
      approved: true,
    };
    const intent = adaptWindowMovementToIntent(input, { ...ctx, ttlMs: 4000 })!;
    expect(intent).toMatchObject({
      kind: 'spatial.move', channels: ['window-bounds'], priority: 100,
      interruptPolicy: 'preempt', movementId: 'roam-9', windowGeneration: 3,
      targetId: 'target-1', observationGeneration: 4, ttlMs: 4000,
    });
    expect(intent.channels).not.toContain('root-local');
    const payload = intent.payload as Record<string, unknown>;
    expect(payload).not.toHaveProperty('approved');
    expect(payload).not.toHaveProperty('observationGeneration');
    expect(adaptWindowMovementToIntent({ ...input, movementId: 'roam-x', windowGeneration: 3, source: 'roam' }, ctx))
      .toMatchObject({ priority: SPATIAL_MOVE_PRIORITY.roam });
  });

  it('非法 movementId/速度/路径/锚点/TTL fail-closed', () => {
    const base = { movementId: 'roam-1', windowGeneration: 3, source: 'roam' as const };
    expect(adaptWindowMovementToIntent({ ...base, movementId: ' ' }, ctx)).toBeNull();
    expect(adaptWindowMovementToIntent({ ...base, speedDip: -1 }, ctx)).toBeNull();
    expect(adaptWindowMovementToIntent({ ...base, pathDip: [{ x: 1, y: Number.NaN }] }, ctx)).toBeNull();
    expect(adaptWindowMovementToIntent({ ...base, approachAnchor: { x: 1 } as never }, ctx)).toBeNull();
    expect(adaptWindowMovementToIntent(base, { ...ctx, ttlMs: 0 })).toBeNull();
    expect(adaptApproachPlanToIntents({} as ApproachPlan, {
      ...ctx, targetId: 'target-1', observationGeneration: 4,
    }).warnings).toContain('invalid-approach-plan');
  });
});
