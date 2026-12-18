import {
  ApproachController,
  type ApproachBeginInput,
  type ApproachDecision,
  type ApproachWindowPosition,
  type SpatialTarget,
} from '@wbfm/shared/schemas';

export const display = {
  displayId: 'd1',
  geometryVersion: 7,
  scaleFactor: 1.5,
  workAreaDip: { x: 0, y: 0, width: 1920, height: 1040 },
};
export const displayRef = { displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5 };
export const petSize = { width: 271, height: 480 };
export const baseApproach = { display, petSize, roamingAllowed: true };
export const context = {
  intentId: 'intent-1',
  actorId: 'actor:xuetuan',
  activityId: 'activity-1',
  generation: 3,
  createdAt: 1000,
  now: 1200,
};
export const movement = { movementId: 'roam-1', windowGeneration: 3 };
export const identity = { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: 'window/button' };
export const rect = {
  space: 'dipGlobal' as const,
  x: 600,
  y: 300,
  width: 120,
  height: 80,
  displayId: 'd1',
  scaleFactor: 1.5,
  geometryVersion: 7,
  observedAt: 1000,
};

export function makeTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1',
    observationGeneration: 4,
    providerIdentity: identity,
    kind: 'button',
    verificationState: 'verified',
    actionable: true,
    confidence: 0.95,
    targetRect: { ...rect },
    approachAnchor: null,
    observedAt: 1000,
    expiresAt: 5000,
    ...overrides,
  };
}

export function makeRequest(overrides: Partial<ApproachBeginInput> = {}): ApproachBeginInput {
  return { target: makeTarget(), approach: baseApproach, context, movement, ...overrides };
}

export function startApproach(overrides: Partial<ApproachBeginInput> = {}) {
  const controller = new ApproachController();
  const decision = controller.begin(makeRequest(overrides));
  return { controller, decision, snapshot: controller.snapshot() };
}

export function matchingPosition(decision: ApproachDecision): ApproachWindowPosition {
  const plan = decision.plan;
  if (!plan || plan.status !== 'reachable' || !plan.anchor) throw new Error('expected reachable plan');
  const { anchor } = plan;
  return {
    x: anchor.x - petSize.width / 2,
    y: anchor.y - petSize.height,
    width: petSize.width,
    height: petSize.height,
    displayId: anchor.displayId,
    geometryVersion: anchor.geometryVersion,
  };
}
