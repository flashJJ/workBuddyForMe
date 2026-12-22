import type { ApproachPhase, DisplayGeometrySnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import type { PetApproachCandidate, PetApproachEvent } from '@wbfm/shared/pet';
import type { TargetHighlightState } from '../target-highlight-contract';
import type { TargetHighlightOverlay } from '../target-highlight-overlay';

export const geometry: DisplayGeometrySnapshot = {
  geometryVersion: 2, observedAt: 1,
  displays: [
    { displayId: '1', geometryVersion: 2, scaleFactor: 1, isPrimary: true,
      boundsPhysical: { x: 0, y: 0, width: 1920, height: 1080 },
      workAreaPhysical: { x: 0, y: 0, width: 1920, height: 1040 },
      boundsDip: { x: 0, y: 0, width: 1920, height: 1080 }, observedAt: 1 },
    { displayId: '2', geometryVersion: 2, scaleFactor: 1.5, isPrimary: false,
      boundsPhysical: { x: 2880, y: -300, width: 3840, height: 2160 },
      workAreaPhysical: { x: 2880, y: -300, width: 3840, height: 2100 },
      boundsDip: { x: 1920, y: -200, width: 2560, height: 1440 }, observedAt: 1 },
  ],
};

export function makeTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 't1', observationGeneration: 4,
    providerIdentity: { provider: 'uia', windowHandle: 'SECRET_HANDLE', processId: 98765, uiaPath: 'SECRET_PATH/button' },
    kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
    targetRect: { space: 'dipGlobal', x: 600, y: 300, width: 120, height: 80,
      displayId: '1', scaleFactor: 1, geometryVersion: 2, observedAt: 0 },
    approachAnchor: null, observedAt: 0, expiresAt: 30_000,
    ...overrides,
  };
}

export function makeEvent(options: {
  phase?: ApproachPhase; stopReason?: string | null; sessionId?: string | null;
  target?: SpatialTarget | null; generation?: number; windowGeneration?: number;
  geometryVersion?: number; display?: PetApproachEvent['display']; candidates?: PetApproachCandidate[];
} = {}): PetApproachEvent {
  const phase = options.phase ?? 'indicating';
  const sessionId = options.sessionId !== undefined
    ? options.sessionId
    : phase === 'idle' || phase === 'stopped' ? null : 't1@4:s1';
  const geometryVersion = options.geometryVersion ?? 2;
  return {
    windowGeneration: options.windowGeneration ?? 1,
    geometryVersion,
    generation: options.generation ?? 1,
    origin: 'user-request',
    display: options.display ?? { displayId: '1', geometryVersion, scaleFactor: 1 },
    snapshot: {
      phase, epoch: 1, sessionId,
      activityId: sessionId ? 'activity-1' : null,
      target: options.target !== undefined ? options.target : makeTarget(),
      plan: null, indication: null, movementId: null, windowGeneration: 1,
      lastPosition: null, stopReason: options.stopReason ?? null, intents: [],
    },
    decision: null,
    ...(options.candidates !== undefined ? { candidates: options.candidates } : {}),
  };
}

export function makeCandidate(id: string, labelSummary: string): PetApproachCandidate {
  return { candidateId: id, labelSummary, confidence: 0.4,
    target: makeTarget({ targetId: id, verificationState: 'needs_confirmation', actionable: false }) };
}

export function createFakeOverlay() {
  const updates: Array<TargetHighlightState | null> = [];
  const counts = { clear: 0, close: 0 };
  let visible = false;
  const overlay: TargetHighlightOverlay = {
    update(state) {
      updates.push(state);
      visible = state !== null;
      return true;
    },
    clear() {
      counts.clear += 1;
      visible = false;
    },
    close() {
      counts.close += 1;
      visible = false;
    },
    isVisible: () => visible,
  };
  return { overlay, updates, counts, isVisible: () => visible };
}
