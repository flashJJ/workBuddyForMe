import { describe, expect, it, vi } from 'vitest';
import type { SpatialTarget } from '@wbfm/shared/schemas';
import type { PetApproachEvent, PetRoamingSignalSnapshot, PetSpatialContext } from '@wbfm/shared/pet';
import { ApproachCoordinator } from '../approach-coordinator';
import { normalizeApproachOrigin } from '../approach-context';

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
const target: SpatialTarget = {
  targetId: 'target-1', observationGeneration: 4,
  providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
  kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
  targetRect: {
    space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
    displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
  },
  approachAnchor: null, observedAt: 1_000, expiresAt: 5_000,
};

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

describe('v7.9 ApproachCoordinator origin 数据流', () => {
  it('缺省/非法 origin 归一为 user-request；显式 background 透传并跨停止事件保留', () => {
    expect(normalizeApproachOrigin(undefined)).toBe('user-request');
    expect(normalizeApproachOrigin('background')).toBe('background');
    expect(normalizeApproachOrigin('scheduled')).toBe('user-request');

    const fallback = setup();
    expect(fallback.coordinator.requestApproach({ target, roamingAllowed: true })).toBe(true);
    expect(fallback.events.at(-1)?.origin).toBe('user-request');
    expect(fallback.coordinator.currentEvent()?.origin).toBe('user-request');

    const invalid = setup();
    expect(invalid.coordinator.requestApproach({
      target, roamingAllowed: true, origin: 'scheduled' as never,
    })).toBe(true);
    expect(invalid.events.at(-1)?.origin).toBe('user-request');

    const background = setup();
    expect(background.coordinator.requestApproach({
      target, roamingAllowed: false, origin: 'background',
    })).toBe(true);
    expect(background.events.at(-1)?.origin).toBe('background');
    background.coordinator.clear();
    expect(background.events.at(-1)?.origin).toBe('background');
    expect(background.coordinator.currentEvent()?.origin).toBe('background');
  });
});
