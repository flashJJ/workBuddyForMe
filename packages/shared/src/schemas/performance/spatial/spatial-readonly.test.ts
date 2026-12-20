import { describe, expect, it } from 'vitest';
import type { SpatialTarget } from '../../media/spatial/target';
import { composeReadonlyTargetActivities } from './spatial-readonly';

const DISPLAY = { displayId: 'main', geometryVersion: 1, scaleFactor: 1, workAreaDip: { x: 0, y: 0, width: 1600, height: 900 } };
const APPROACH = { display: DISPLAY, petSize: { width: 270, height: 480 }, roamingAllowed: true };

function target(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1',
    observationGeneration: 3,
    providerIdentity: { provider: 'uia', windowHandle: '1234', processId: 42, uiaPath: '42.1.2' },
    kind: 'button',
    verificationState: 'verified',
    actionable: true,
    confidence: 0.8,
    targetRect: {
      space: 'dipGlobal', x: 700, y: 300, width: 160, height: 40,
      displayId: 'main', scaleFactor: 1, geometryVersion: 1, observedAt: 1000,
    },
    approachAnchor: null,
    observedAt: 1000,
    expiresAt: 9000,
    ...overrides,
  };
}

const CTX = { intentId: 'intent-obs', activityId: 'activity-1', generation: 2, createdAt: 1000, now: 1000 };
const SAFE_INDICATOR = { pointerEventsNone: true, focusable: false };
const USER_ONCE = { kind: 'uia_tree' as const, mode: 'user_once' as const };

describe('v7.71 U4-2：只读观察与非拦截指示组合', () => {
  it('默认未授权观察为 0；指示不安全/非法上下文/非法目标 fail-closed', () => {
    expect(composeReadonlyTargetActivities({ context: CTX, target: target(), indicator: SAFE_INDICATOR }))
      .toMatchObject({
        status: 'blocked', reason: 'observation-unauthorized', subActivities: [], intents: [], intentIds: [],
      });
    expect(composeReadonlyTargetActivities({
      context: CTX, target: target(), indicator: SAFE_INDICATOR,
      observation: { kind: 'uia_tree', mode: 'scheduled' },
    })).toMatchObject({ status: 'blocked', reason: 'scheduled-disabled', subActivities: [], intents: [] });
    expect(composeReadonlyTargetActivities({
      context: CTX, target: target(), indicator: SAFE_INDICATOR,
      observation: { kind: 'screenshot', mode: 'user_once' },
    })).toMatchObject({ status: 'blocked', reason: 'screenshot-disabled', subActivities: [], intents: [] });
    expect(composeReadonlyTargetActivities({
      context: CTX, target: target(), indicator: SAFE_INDICATOR,
      observation: { ...USER_ONCE, context: { locked: true } },
    })).toMatchObject({ status: 'blocked', reason: 'locked', subActivities: [], intents: [] });
    for (const indicator of [{ pointerEventsNone: false, focusable: false }, { pointerEventsNone: true, focusable: true }, undefined]) {
      expect(composeReadonlyTargetActivities({
        context: CTX, target: target(), indicator, observation: USER_ONCE,
      })).toMatchObject({ status: 'blocked', reason: 'indicator-unsafe', subActivities: [], intents: [] });
    }
    expect(composeReadonlyTargetActivities({ context: { ...CTX, intentId: '' }, target: target(), observation: USER_ONCE }))
      .toMatchObject({ status: 'blocked', reason: 'invalid-context', subActivities: [], intents: [] });
    expect(composeReadonlyTargetActivities({
      context: CTX, target: { ...target(), targetId: '' }, indicator: SAFE_INDICATOR, observation: USER_ONCE,
    })).toMatchObject({ status: 'blocked', reason: 'invalid-target', subActivities: [], intents: [] });
  });

  it('唯一授权目标：observe/attention/highlight/subtitle/approach 共享同一 activity/target/generation', () => {
    const result = composeReadonlyTargetActivities({
      context: CTX,
      target: target(),
      observation: USER_ONCE,
      indicator: SAFE_INDICATOR,
      approach: APPROACH,
      movementId: 'movement-1',
      windowGeneration: 1,
    });
    expect(result).toMatchObject({
      status: 'active', activityId: 'activity-1', targetId: 'target-1', observationGeneration: 3,
      selectionRequired: false,
    });
    expect(result.subActivities.map((item) => item.kind))
      .toEqual(['observe', 'attention', 'highlight', 'subtitle', 'approach']);
    for (const activity of result.subActivities) {
      expect(activity).toMatchObject({
        activityId: 'activity-1', targetId: 'target-1', observationGeneration: 3,
      });
    }
    const byKind = Object.fromEntries(result.subActivities.map((item) => [item.kind, item]));
    expect(byKind.observe!.channels).toEqual(['desktop-observe']);
    expect(byKind.attention!.channels).toEqual(['gaze']);
    expect(byKind.highlight).toMatchObject({ nonIntercepting: true, tone: 'confident', channels: [] });
    expect(byKind.subtitle!.channels).toEqual(['subtitle']);
    expect(byKind.approach!.channels).toEqual(['window-bounds']);
    expect(result.intents.map((intent) => intent.kind))
      .toEqual(['spatial.observe', 'spatial.gaze', 'spatial.subtitle', 'spatial.move']);
    expect(result.intents.every((intent) => intent.activityId === 'activity-1')).toBe(true);
    expect(result.intents.every((intent) => intent.targetId === 'target-1')).toBe(true);
    expect(result.intents.every((intent) => intent.observationGeneration === 3)).toBe(true);
    expect(result.intents.every((intent) => !intent.channels.includes('desktop-write'))).toBe(true);
    expect(result.intentIds).toEqual(result.intents.map((intent) => intent.intentId));
    expect(result.intents.filter((intent) => intent.kind === 'spatial.observe')).toHaveLength(1);
    expect(result.intents.find((intent) => intent.kind === 'spatial.observe')!.payload)
      .toEqual({
        targetId: 'target-1', observationGeneration: 3,
        observationKind: 'uia_tree', observationMode: 'user_once',
      });
  });

  it('多义目标进入选择：不自动选一、不生成移动意图；提示为不确定语气', () => {
    const ambiguousTarget = target({ verificationState: 'needs_confirmation', actionable: false, confidence: 0.4 });
    const result = composeReadonlyTargetActivities({
      context: CTX,
      target: ambiguousTarget,
      candidates: [ambiguousTarget, target({ targetId: 'target-2', verificationState: 'needs_confirmation', actionable: false })],
      observation: USER_ONCE,
      indicator: SAFE_INDICATOR,
      approach: APPROACH,
    });
    expect(result).toMatchObject({
      status: 'needs-confirmation', reason: 'ambiguous-target', selectionRequired: true,
    });
    expect(result.intents.some((intent) => intent.kind === 'spatial.move')).toBe(false);
    const approach = result.subActivities.find((item) => item.kind === 'approach');
    expect(approach).toMatchObject({ state: 'awaiting-selection', channels: ['window-bounds'] });
    const highlight = result.subActivities.find((item) => item.kind === 'highlight');
    const subtitle = result.subActivities.find((item) => item.kind === 'subtitle');
    expect(highlight).toMatchObject({ state: 'awaiting-selection', tone: 'uncertain', nonIntercepting: true });
    expect(subtitle).toMatchObject({ tone: 'uncertain' });
    expect(result.warnings).toContain('selection-required');
  });

  it('no-go 原地模式只保留注视/提示，不申请 window-bounds 移动', () => {
    const result = composeReadonlyTargetActivities({
      context: CTX, target: target(), observation: USER_ONCE, indicator: SAFE_INDICATOR,
      approach: { ...APPROACH, roamingAllowed: false },
    });
    expect(result.status).toBe('active');
    expect(result.intents.some((intent) => intent.kind === 'spatial.move')).toBe(false);
    expect(result.subActivities.find((item) => item.kind === 'approach')!.state).toBe('degraded');
    expect(result.warnings.some((item) => item.startsWith('movement-not-requested'))).toBe(true);
  });

  it('关闭/过期/滚动消失/遮挡/取消立即清理全部子活动且不生成意图', () => {
    for (const reason of ['window-closed', 'expired', 'scroll-gone', 'occluded', 'user-cancelled', 'reselect', 'cleared']) {
      const result = composeReadonlyTargetActivities({
        context: CTX, target: target(), observation: USER_ONCE, indicator: SAFE_INDICATOR,
        approach: APPROACH, invalidation: reason,
      });
      expect(result, reason).toMatchObject({
        status: 'cleared', reason, activityId: null, targetId: null, observationGeneration: null,
        subActivities: [], intents: [], intentIds: [],
      });
    }
    expect(composeReadonlyTargetActivities({
      context: CTX, target: target({ expiresAt: 1000, observedAt: 999 }), observation: USER_ONCE,
      indicator: SAFE_INDICATOR, approach: APPROACH,
    })).toMatchObject({ status: 'cleared', reason: 'target-expired', subActivities: [], intents: [] });
    expect(composeReadonlyTargetActivities({
      context: CTX, target: target({ verificationState: 'stale', actionable: false }), observation: USER_ONCE,
      indicator: SAFE_INDICATOR, approach: APPROACH,
    })).toMatchObject({ status: 'cleared', reason: 'target-stale', subActivities: [], intents: [] });
  });

  it('定时观察仅在显式启用+合法间隔时授权；截图独立开关不绕过', () => {
    const scheduled = composeReadonlyTargetActivities({
      context: CTX, target: target(), indicator: SAFE_INDICATOR,
      observation: { kind: 'uia_tree', mode: 'scheduled', settings: { petObservationEnabled: true, petObservationIntervalSec: 60 } },
      approach: APPROACH,
    });
    expect(scheduled.status).toBe('active');
    expect(composeReadonlyTargetActivities({
      context: CTX, target: target(), indicator: SAFE_INDICATOR,
      observation: { kind: 'uia_tree', mode: 'scheduled', settings: { petObservationEnabled: true, petObservationIntervalSec: 59 } },
      approach: APPROACH,
    })).toMatchObject({ status: 'blocked', reason: 'interval-invalid', subActivities: [] });
    expect(composeReadonlyTargetActivities({
      context: CTX, target: target(), indicator: SAFE_INDICATOR,
      observation: { kind: 'screenshot', mode: 'user_once', settings: { petObservationScreenshot: true } },
      approach: APPROACH,
    }).status).toBe('active');
  });
});
