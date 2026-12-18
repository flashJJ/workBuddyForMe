import { describe, expect, it } from 'vitest';
import type { SpatialTarget } from '../../schemas/media/spatial/target';
import { parsePetApproachControlRequest } from './contract';
import { petApproachInputSchema } from '../../schemas/pet-mcp';
import {
  PET_APPROACH_EVENT_CHANNEL,
  PET_APPROACH_QUERY_CHANNEL,
  parsePetApproachEvent,
} from './contract';
import { parseApproachCandidates, validateApproachCandidates } from './candidates';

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

const target: SpatialTarget = {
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

describe('v7.9 approach 多义候选契约', () => {
  const candidateTarget = {
    ...target,
    targetId: 'target-a', observationGeneration: 4,
    providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button-a' },
    verificationState: 'needs_confirmation', actionable: false, confidence: 0.4,
    targetRect: {
      space: 'dipGlobal', x: 700, y: 320, width: 100, height: 60,
      displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
    },
    approachAnchor: null, observedAt: 1_000, expiresAt: 4_800,
  };
  const candidate = { candidateId: 'c1', labelSummary: '按钮 A', confidence: 0.4, target: candidateTarget };
  const withCandidates = (candidates: unknown) =>
    event({ snapshot: { ...snapshot, target }, candidates });

  it('合法候选随事件下发；缺省/空候选不改变旧事件形状', () => {
    expect(parsePetApproachEvent(event())?.candidates).toBeUndefined();
    expect(parsePetApproachEvent(event({ candidates: [] }))?.candidates).toBeUndefined();
    const parsed = parsePetApproachEvent(withCandidates([candidate]));
    expect(parsed?.candidates).toHaveLength(1);
    expect(parsed?.candidates?.[0]).toMatchObject({
      candidateId: 'c1', labelSummary: '按钮 A', confidence: 0.4,
      target: { targetId: 'target-a', actionable: false, verificationState: 'needs_confirmation' },
    });
    expect(parseApproachCandidates(undefined)).toEqual([]);
    expect(parseApproachCandidates([candidate])).toHaveLength(1);
  });

  it('非法/伪造可信字段/身份或代际不一致/超限候选整组拒绝事件', () => {
    const nine = Array.from({ length: 9 }, (_, index) => ({
      ...candidate, candidateId: `c${index}`,
      target: { ...candidateTarget, targetId: `target-${index}` },
    }));
    const forgedActionable = {
      ...candidate, target: { ...candidateTarget, verificationState: 'verified', actionable: true },
    };
    const forgedVerified = { ...candidate, target: { ...candidateTarget, verificationState: 'verified' } };
    const withAnchor = {
      ...candidate,
      target: {
        ...candidateTarget,
        approachAnchor: {
          x: 1, y: 1, space: 'dipGlobal', displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
        },
      },
    };
    const otherWindow = {
      ...candidate,
      target: {
        ...candidateTarget,
        providerIdentity: { provider: 'uia', windowHandle: '0xB', processId: 42, uiaPath: 'window/button-a' },
      },
    };
    const cases: unknown[] = [
      'not-array',
      nine,
      [forgedActionable],
      [forgedVerified],
      [withAnchor],
      [otherWindow],
      [{ ...candidate, confidence: 1.5 }],
      [{ ...candidate, extra: true }],
      [candidate, { ...candidate, candidateId: 'c1', target: { ...candidateTarget, targetId: 'target-b' } }],
      [candidate, { ...candidate, candidateId: 'c2' }],
      [{ ...candidate, target: { ...candidateTarget, observationGeneration: 3 } }],
      [{ ...candidate, target: { ...candidateTarget, expiresAt: 6_000 } }],
      [{ ...candidate, target: { ...candidateTarget, targetRect: { ...candidateTarget.targetRect, displayId: 'd2' } } }],
      [{ ...candidate, target: { ...candidateTarget, targetRect: { ...candidateTarget.targetRect, geometryVersion: 6 } } }],
      [{ ...candidate, target: { ...candidateTarget, targetRect: { ...candidateTarget.targetRect, scaleFactor: 1 } } }],
      [{ ...candidate, target: { ...candidateTarget, targetRect: { ...candidateTarget.targetRect, space: 'physicalGlobal' } } }],
    ];
    for (const raw of cases) {
      expect(parsePetApproachEvent(withCandidates(raw)), JSON.stringify(raw).slice(0, 80)).toBeNull();
    }
    expect(validateApproachCandidates([candidate], {
      target, display: { displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5 }, now: 2_000,
      displayBounds: { x: 0, y: 0, width: 1920, height: 1040 },
    })).toHaveLength(1);
    expect(validateApproachCandidates([candidate], {
      target, display: { displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5 }, now: 2_000,
      displayBounds: { x: 0, y: 0, width: 700, height: 600 },
    })).toBeNull();
    expect(validateApproachCandidates([candidate], {
      target, display: { displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5 }, now: 2_000, displayBounds: null,
    })).toBeNull();
    expect(validateApproachCandidates([candidate], {
      target, display: { displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5 }, now: 4_800,
      displayBounds: { x: 0, y: 0, width: 1920, height: 1040 },
    })).toBeNull();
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

  it('set 可携带合法候选；超限、可信字段伪造与 clear 携带候选均拒绝', () => {
    const candidateTarget = {
      ...target, targetId: 'target-a', verificationState: 'needs_confirmation', actionable: false,
      confidence: 0.4, approachAnchor: null, expiresAt: 4_800,
    };
    const candidate = { candidateId: 'c1', labelSummary: '按钮 A', confidence: 0.4, target: candidateTarget };
    expect(petApproachInputSchema.safeParse({ action: 'set', target, candidates: [candidate] }).success).toBe(true);
    expect(petApproachInputSchema.safeParse({
      action: 'set', target, candidates: Array.from({ length: 9 }, (_, i) => ({
        ...candidate, candidateId: `c${i}`, target: { ...candidateTarget, targetId: `target-${i}` },
      })),
    }).success).toBe(false);
    expect(petApproachInputSchema.safeParse({
      action: 'set', target, candidates: [{ ...candidate, target: { ...candidateTarget, actionable: true, verificationState: 'verified' } }],
    }).success).toBe(false);
    expect(petApproachInputSchema.safeParse({
      action: 'set', target, candidates: [{ ...candidate, target: { ...candidateTarget, verificationState: 'verified' } }],
    }).success).toBe(false);
    expect(petApproachInputSchema.safeParse({
      action: 'set', target, candidates: [{ ...candidate, extra: true }],
    }).success).toBe(false);
    expect(petApproachInputSchema.safeParse({ action: 'clear', candidates: [candidate] }).success).toBe(false);
  });
});
