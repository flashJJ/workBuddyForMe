import { describe, expect, it, vi } from 'vitest';
import type { SpatialTarget } from '@wbfm/shared/schemas';
import type { PetApproachEvent, PetRoamingSignalSnapshot, PetSpatialContext } from '@wbfm/shared/pet';
import { ApproachCoordinator } from '../approach-coordinator';

const PET_SIZE = { width: 271, height: 480 };
const BOUNDS = { x: 100, y: 500, width: 271, height: 480 };
const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };
const CTX: PetSpatialContext = {
  ...BOUNDS, windowGeneration: 3, displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, observedAt: 1_000,
};
const quietSignals: PetRoamingSignalSnapshot = {
  locked: false, suspended: false, fullscreen: false, meeting: false,
  presentation: false, onBattery: false, remoteSession: false,
};
const identity = { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: 'window/button' };
const target: SpatialTarget = {
  targetId: 'target-1', observationGeneration: 4, providerIdentity: identity,
  kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
  targetRect: {
    space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
    displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
  },
  approachAnchor: null, observedAt: 1_000, expiresAt: 5_000,
};
const candidateTarget = {
  ...target, targetId: 'target-a', verificationState: 'needs_confirmation' as const, actionable: false,
  confidence: 0.4, expiresAt: 4_800,
  providerIdentity: { ...identity, uiaPath: 'window/button-a' },
  targetRect: {
    space: 'dipGlobal' as const, x: 700, y: 320, width: 100, height: 60,
    displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
  },
};
const candidate = (id = 'c1', overrides: Record<string, unknown> = {}) => ({
  candidateId: id, labelSummary: `候选 ${id}`, confidence: 0.4, target: candidateTarget, ...overrides,
});

function setup() {
  const events: PetApproachEvent[] = [];
  const coordinator = new ApproachCoordinator({
    now: () => 1_200,
    getWindowGeneration: () => 3,
    getSpatialContext: () => CTX,
    getDisplayGeometry: () => ({ geometryVersion: 7, observedAt: 1_000, displays: [{
      displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, isPrimary: true,
      boundsPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
      workAreaPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
      boundsDip: { x: 0, y: 0, width: 1920, height: 1040 }, observedAt: 1_000,
    }] }),
    getWorkArea: () => WORK_AREA,
    getPetSize: () => PET_SIZE,
    getWindow: () => ({ isDestroyed: () => false, getBounds: () => ({ ...BOUNDS }) }),
    getSignals: () => ({ ...quietSignals }),
    subscribeSignals: () => () => undefined,
    isPrivacyActive: () => false,
    startMove: vi.fn(() => true),
    stopMove: vi.fn(),
    sendEvent: (event: PetApproachEvent) => { events.push(event); },
  });
  return { coordinator, events };
}

describe('v7.9 ApproachCoordinator 多义候选', () => {
  it('合法候选按原顺序进入活跃事件与 currentEvent；不自动选第一', () => {
    const { coordinator, events } = setup();
    const second = candidate('c2', {
      labelSummary: '候选 c2',
      target: { ...candidateTarget, targetId: 'target-b', targetRect: { ...candidateTarget.targetRect, x: 820 } },
    });
    expect(coordinator.requestApproach({ target, roamingAllowed: true, candidates: [candidate(), second] })).toBe(true);
    const last = events.at(-1)!;
    expect(last.candidates?.map((item) => item.candidateId)).toEqual(['c1', 'c2']);
    expect(coordinator.currentEvent()?.candidates).toHaveLength(2);
    expect(last.snapshot.phase).toBe('approaching');
    expect(last.candidates?.every((item) => item.target.actionable === false)).toBe(true);
  });

  it('physicalGlobal 候选按同一显示几何规范化为 dipGlobal 后接受', () => {
    const { coordinator, events } = setup();
    const physical = candidate('c1', {
      target: {
        ...candidateTarget,
        targetRect: {
          space: 'physicalGlobal', x: 1_050, y: 480, width: 150, height: 90,
          displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
        },
      },
    });
    expect(coordinator.requestApproach({ target, roamingAllowed: true, candidates: [physical] })).toBe(true);
    expect(events.at(-1)?.candidates?.[0]?.target.targetRect).toMatchObject({
      space: 'dipGlobal', x: 700, y: 320, width: 100, height: 60,
    });
  });

  it('伪造可信字段/身份或代际不一致/超限/越界/过期/重复/畸形候选整组丢弃', () => {
    const nine = Array.from({ length: 9 }, (_, index) => candidate(`c${index}`, {
      target: { ...candidateTarget, targetId: `target-${index}` },
    }));
    const cases: Array<[string, unknown]> = [
      ['not-array', 'bad'],
      ['nine', nine],
      ['actionable', [candidate('c1', { target: { ...candidateTarget, verificationState: 'verified', actionable: true } })]],
      ['verified', [candidate('c1', { target: { ...candidateTarget, verificationState: 'verified' } })]],
      ['anchor', [candidate('c1', {
        target: { ...candidateTarget, approachAnchor: { ...target.targetRect, space: 'dipGlobal' } },
      })]],
      ['other-window', [candidate('c1', {
        target: { ...candidateTarget, providerIdentity: { ...identity, windowHandle: '0xB', uiaPath: 'window/button-a' } },
      })]],
      ['other-generation', [candidate('c1', { target: { ...candidateTarget, observationGeneration: 3 } })]],
      ['display', [candidate('c1', { target: { ...candidateTarget, targetRect: { ...candidateTarget.targetRect, displayId: 'd2' } } })]],
      ['geometry', [candidate('c1', { target: { ...candidateTarget, targetRect: { ...candidateTarget.targetRect, geometryVersion: 6 } } })]],
      ['scale', [candidate('c1', { target: { ...candidateTarget, targetRect: { ...candidateTarget.targetRect, scaleFactor: 1 } } })]],
      ['ttl-extended', [candidate('c1', { target: { ...candidateTarget, expiresAt: 6_000 } })]],
      ['expired', [candidate('c1', { target: { ...candidateTarget, observedAt: 1_000, expiresAt: 1_100 } })]],
      ['out-of-bounds', [candidate('c1', { target: { ...candidateTarget, targetRect: { ...candidateTarget.targetRect, x: 1_900 } } })]],
      ['duplicate', [candidate(), candidate()]],
      ['extra-field', [candidate('c1', { extra: true })]],
      ['confidence', [candidate('c1', { confidence: 2 })]],
    ];
    for (const [name, candidates] of cases) {
      const { coordinator, events } = setup();
      expect(coordinator.requestApproach({ target, roamingAllowed: false, candidates }), name).toBe(true);
      expect(events.at(-1)?.candidates, name).toBeUndefined();
    }
  });

  it('无候选行为不变；停止事件清除候选；新无候选请求不继承旧候选', () => {
    const { coordinator, events } = setup();
    expect(coordinator.requestApproach({ target, roamingAllowed: false })).toBe(true);
    expect(events.at(-1)).not.toHaveProperty('candidates');
    expect(coordinator.requestApproach({ target, roamingAllowed: false, candidates: [candidate()] })).toBe(true);
    expect(events.at(-1)?.candidates).toHaveLength(1);
    coordinator.clear('cleared');
    expect(events.at(-1)).not.toHaveProperty('candidates');
    expect(coordinator.requestApproach({ target, roamingAllowed: false })).toBe(true);
    expect(events.at(-1)).not.toHaveProperty('candidates');
  });
});
