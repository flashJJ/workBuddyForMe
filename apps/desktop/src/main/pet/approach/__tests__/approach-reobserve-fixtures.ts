import { vi } from 'vitest';
import type { DisplayGeometrySnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import type { PetApproachEvent, PetRoamingSignalSnapshot, PetSpatialContext } from '@wbfm/shared/pet';
import type { RoamSnapshot } from '../../motion/pet-roaming';
import { ApproachCoordinator } from '../approach-coordinator';
import type { ApproachMoveStart } from '../approach-contracts';
import type { ApproachReobserveFn, ApproachTargetObservation } from '../approach-reobserve';

export const PET_SIZE = { width: 271, height: 480 };
export const BOUNDS = { x: 100, y: 500, width: 271, height: 480 };
export const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };
export const CTX: PetSpatialContext = {
  ...BOUNDS, windowGeneration: 3, displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, observedAt: 1_000,
};
export const GEOMETRY: DisplayGeometrySnapshot = {
  geometryVersion: 7, observedAt: 1_000, displays: [{
    displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, isPrimary: true,
    boundsPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
    workAreaPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
    boundsDip: { x: 0, y: 0, width: 1920, height: 1040 }, observedAt: 1_000,
  }],
};
export const identity = { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: 'window/button' };
export const target: SpatialTarget = {
  targetId: 'target-1', observationGeneration: 4, providerIdentity: identity,
  kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
  targetRect: {
    space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
    displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
  },
  approachAnchor: null, observedAt: 1_000, expiresAt: 5_000,
};
export const quietSignals: PetRoamingSignalSnapshot = {
  locked: false, suspended: false, fullscreen: false, meeting: false,
  presentation: false, onBattery: false, remoteSession: false,
};

export function observation(overrides: Partial<ApproachTargetObservation> = {}): ApproachTargetObservation {
  return {
    available: true, targetId: 'target-1', providerIdentity: identity, observationGeneration: 4,
    verificationState: 'verified', occlusion: 'visible',
    rect: target.targetRect, display: { displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5 },
    observedAt: 1_200, actionable: false, ...overrides,
  };
}

export function roamArrived(): RoamSnapshot {
  return {
    state: 'stopped', movementId: null, position: { x: 525, y: 528 },
    home: { x: BOUNDS.x, y: BOUNDS.y }, path: [], targetIndex: 1, direction: 1,
    turns: 0, stopReason: 'arrived', pausedReason: null, distanceMovedDip: 0, writeCount: 0,
    speedDip: 76.28,
  };
}

export function setup(reobserve?: ApproachReobserveFn) {
  let now = 1_200;
  let seq = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  const events: PetApproachEvent[] = [];
  const starts: ApproachMoveStart[] = [];
  const startMove = vi.fn((move: ApproachMoveStart) => { starts.push(move); return true; });
  const stopMove = vi.fn();
  const coordinator = new ApproachCoordinator({
    now: () => now,
    setTimeout: ((fn: () => void, delay?: number) => {
      const id = ++seq;
      timers.set(id, { fn, at: now + Math.max(0, delay ?? 0) });
      return id as unknown as ReturnType<typeof setTimeout>;
    }) as unknown as typeof setTimeout,
    clearTimeout: ((id: ReturnType<typeof setTimeout>) => {
      timers.delete(id as unknown as number);
    }) as typeof clearTimeout,
    getWindowGeneration: () => 3,
    getSpatialContext: () => CTX,
    getDisplayGeometry: () => GEOMETRY,
    getWorkArea: () => WORK_AREA,
    getPetSize: () => PET_SIZE,
    getWindow: () => ({ isDestroyed: () => false, getBounds: () => ({ ...BOUNDS }) }),
    getSignals: () => ({ ...quietSignals }),
    subscribeSignals: () => () => undefined,
    refreshSignals: () => undefined,
    isPrivacyActive: () => false,
    startMove, stopMove,
    sendEvent: (event: PetApproachEvent) => { events.push(event); },
    ...(reobserve ? { reobserveTarget: reobserve } : {}),
  });
  const advance = (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at > now) break;
      timers.delete(id); timer.fn();
    }
  };
  return { coordinator, events, starts, startMove, stopMove, advance };
}

export const flush = () => new Promise<void>((resolve) => setTimeout(resolve, 0));
