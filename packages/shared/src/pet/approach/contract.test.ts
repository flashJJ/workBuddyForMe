import { describe, expect, it } from 'vitest';
import { parsePetApproachControlRequest } from './contract';
import { petApproachInputSchema } from '../../schemas/pet-mcp';
import {
  PET_APPROACH_EVENT_CHANNEL,
  PET_APPROACH_QUERY_CHANNEL,
  parsePetApproachEvent,
} from './contract';

const snapshot = {
  phase: 'approaching', epoch: 1, sessionId: 'target-1@4:s1', activityId: 'a1',
  target: { targetId: 'target-1' }, plan: { status: 'reachable' }, indication: null,
  movementId: 'approach-1-1:s1', windowGeneration: 3, lastPosition: null,
  stopReason: null, intents: [],
} as const;

function event(overrides: Record<string, unknown> = {}) {
  return {
    windowGeneration: 3, geometryVersion: 7, generation: 2,
    display: { displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5 },
    snapshot, decision: null, ...overrides,
  };
}

const target = {
  targetId: 'target-1', observationGeneration: 4,
  providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
  kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.9,
  targetRect: {
    space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
    displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
  },
  approachAnchor: null, observedAt: 1_000, expiresAt: 5_000,
};

describe('v7.9 approach bridge 事件契约', () => {
  it('合法事件解析为克隆结构；decision=null 允许', () => {
    expect(PET_APPROACH_EVENT_CHANNEL).toBe('pet:approach-event');
    expect(PET_APPROACH_QUERY_CHANNEL).toBe('pet:get-approach');
    const parsed = parsePetApproachEvent(event());
    expect(parsed).toMatchObject({
      windowGeneration: 3, geometryVersion: 7, generation: 2,
      display: { displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5 },
      snapshot: { phase: 'approaching', epoch: 1, sessionId: 'target-1@4:s1' },
      decision: null,
    });
  });

  it('origin：旧事件缺省向后兼容为 user-request；background 透传；非法 origin 丢弃', () => {
    expect(parsePetApproachEvent(event())?.origin).toBe('user-request');
    expect(parsePetApproachEvent(event({ origin: 'user-request' }))?.origin).toBe('user-request');
    expect(parsePetApproachEvent(event({ origin: 'background' }))?.origin).toBe('background');
    expect(parsePetApproachEvent(event({ origin: 'scheduled' }))).toBeNull();
    expect(parsePetApproachEvent(event({ origin: null }))).toBeNull();
    expect(parsePetApproachEvent(event({ origin: 1 }))).toBeNull();
  });

  it('非法 geometry/display/phase/generation/decision 一律丢弃', () => {
    expect(parsePetApproachEvent(null)).toBeNull();
    expect(parsePetApproachEvent(event({ geometryVersion: 8 }))).toBeNull();
    expect(parsePetApproachEvent(event({ display: { displayId: 'd1', geometryVersion: 6, scaleFactor: 1 } }))).toBeNull();
    expect(parsePetApproachEvent(event({ display: { displayId: '', geometryVersion: 7, scaleFactor: 1 } }))).toBeNull();
    expect(parsePetApproachEvent(event({ generation: -1 }))).toBeNull();
    expect(parsePetApproachEvent(event({ snapshot: { ...snapshot, phase: 'unknown' } }))).toBeNull();
    expect(parsePetApproachEvent(event({ snapshot: { ...snapshot, epoch: 1.5 } }))).toBeNull();
    expect(parsePetApproachEvent(event({ snapshot: { ...snapshot, intents: 'bad' } }))).toBeNull();
    expect(parsePetApproachEvent(event({ decision: { outcome: 1 } }))).toBeNull();
  });
});

describe('v7.9 approach 控制契约', () => {
  it('只允许白名单 action 与安全 reason；目标/坐标等额外字段一律拒绝', () => {
    expect(parsePetApproachControlRequest({ action: 'cancel', reason: 'user-cancelled' }))
      .toEqual({ action: 'cancel', reason: 'user-cancelled' });
    expect(parsePetApproachControlRequest({ action: 'confirm' })).toEqual({ action: 'confirm' });
    expect(parsePetApproachControlRequest({ action: 'set', target })).toBeNull();
    expect(parsePetApproachControlRequest({ action: 'cancel', reason: '../x' })).toBeNull();
    expect(parsePetApproachControlRequest({ action: 'cancel', target })).toBeNull();
    expect(parsePetApproachControlRequest(null)).toBeNull();
  });
});

describe('v7.9 petApproachInputSchema', () => {
  it('set 校验完整 SpatialTarget；roamingAllowed 可选；clear 不接受额外字段', () => {
    expect(petApproachInputSchema.safeParse({ action: 'set', target }).success).toBe(true);
    expect(petApproachInputSchema.safeParse({ action: 'set', target, roamingAllowed: true }).success).toBe(true);
    expect(petApproachInputSchema.safeParse({ action: 'clear' }).success).toBe(true);
    expect(petApproachInputSchema.safeParse({ action: 'set' }).success).toBe(false);
    expect(petApproachInputSchema.safeParse({ action: 'set', target: { targetId: 'x' } }).success).toBe(false);
    expect(petApproachInputSchema.safeParse({ action: 'set', target, roamingAllowed: 'yes' }).success).toBe(false);
    expect(petApproachInputSchema.safeParse({ action: 'set', target, extra: 1 }).success).toBe(false);
    expect(petApproachInputSchema.safeParse({ action: 'clear', roamingAllowed: true }).success).toBe(false);
  });
});
