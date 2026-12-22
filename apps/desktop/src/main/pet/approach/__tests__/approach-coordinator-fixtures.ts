import { vi } from 'vitest';
import type { SpatialTarget } from '@wbfm/shared/schemas';
import type { PetApproachEvent, PetRoamingSignalSnapshot, PetSpatialContext } from '@wbfm/shared/pet';
import type { RoamSnapshot } from '../../motion/pet-roaming';
import { ApproachCoordinator } from '../approach-coordinator';
import type { ApproachMoveStart } from '../approach-contracts';

export const PET_SIZE = { width: 271, height: 480 };
const BOUNDS = { x: 100, y: 500, width: 271, height: 480 };
const WORK_AREA = { x: 0, y: 0, width: 1920, height: 1040 };
const CTX: PetSpatialContext = {
  ...BOUNDS, windowGeneration: 3, displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, observedAt: 1_000,
};
export const target: SpatialTarget = {
  targetId: 'target-1', observationGeneration: 4,
  providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
  kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
  targetRect: {
    space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
    displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1_000,
  },
  approachAnchor: null, observedAt: 1_000, expiresAt: 5_000,
};
const quietSignals: PetRoamingSignalSnapshot = {
  locked: false, suspended: false, fullscreen: false, meeting: false,
  presentation: false, onBattery: false, remoteSession: false,
};

export function roamSnapshot(
  state: RoamSnapshot['state'], stopReason: string | null,
  patch: Partial<RoamSnapshot> = {},
): RoamSnapshot {
  return {
    state, movementId: null, position: { x: BOUNDS.x, y: BOUNDS.y },
    home: { x: BOUNDS.x, y: BOUNDS.y }, path: [], targetIndex: 1, direction: 1,
    turns: 0, stopReason, pausedReason: null, distanceMovedDip: 0, writeCount: 0,
    speedDip: 76.28, ...patch,
  };
}

export function setup() {
  let now = 1_200;
  let seq = 0;
  const timers = new Map<number, { fn: () => void; at: number }>();
  let signals: PetRoamingSignalSnapshot = { ...quietSignals };
  let privacyActive = false;
  let destroyed = false;
  const listeners = new Set<() => void>();
  const events: PetApproachEvent[] = [];
  const starts: ApproachMoveStart[] = [];
  let startResult = true;
  const startMove = vi.fn((move: ApproachMoveStart) => {
    starts.push(move);
    return startResult;
  });
  const stopMove = vi.fn();
  const deps = {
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
    getSpatialContext: () => (destroyed ? null : CTX),
    getDisplayGeometry: () => ({ geometryVersion: 7, observedAt: 1_000, displays: [{
      displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, isPrimary: true,
      boundsPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
      workAreaPhysical: { x: 0, y: 0, width: 2880, height: 1560 },
      boundsDip: { x: 0, y: 0, width: 1920, height: 1040 }, observedAt: 1_000,
    }] }),
    getWorkArea: () => WORK_AREA,
    getPetSize: () => PET_SIZE,
    getWindow: () => ({ isDestroyed: () => destroyed, getBounds: () => ({ ...BOUNDS }) }),
    getSignals: () => signals,
    subscribeSignals: (listener: () => void) => {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    refreshSignals: () => undefined,
    isPrivacyActive: () => privacyActive,
    startMove,
    stopMove,
    sendEvent: (event: PetApproachEvent) => { events.push(event); },
  };
  const coordinator = new ApproachCoordinator(deps);
  const setSignal = (patch: Partial<PetRoamingSignalSnapshot>) => {
    signals = { ...signals, ...patch };
    for (const listener of [...listeners]) listener();
  };
  const advance = (ms: number) => {
    now += ms;
    for (const [id, timer] of [...timers.entries()].sort((a, b) => a[1].at - b[1].at)) {
      if (timer.at > now) break;
      timers.delete(id);
      timer.fn();
    }
  };
  return {
    coordinator, events, starts, startMove, stopMove, listeners, timers, setSignal, advance,
    setPrivacy: (active: boolean) => { privacyActive = active; },
    setDestroyed: (value: boolean) => { destroyed = value; },
    setStartResult: (value: boolean) => { startResult = value; },
  };
}
