/** ApproachController 测试夹具（批次 23 从 approach-controller.test.ts 外提，守 260 行预警） */
import type { SpatialTarget } from '../../../media/spatial/target';
import {
  ApproachController,
  type ApproachBeginInput,
  type ApproachDecision,
  type ApproachWindowPosition,
} from '../approach-controller';

export const display = {
  displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5,
  workAreaDip: { x: 0, y: 0, width: 1920, height: 1040 },
};
export const petSize = { width: 271, height: 480 };
export const baseApproach = { display, petSize, roamingAllowed: true };
export const context = {
  intentId: 'intent-1', actorId: 'actor:xuetuan', activityId: 'activity-1',
  generation: 3, createdAt: 1000, now: 1200,
};
export const movement = { movementId: 'roam-1', windowGeneration: 3 };
export const identity = { provider: 'uia' as const, windowHandle: '0xA', processId: 42, uiaPath: 'window/button' };
export const rect = {
  space: 'dipGlobal' as const, x: 600, y: 300, width: 120, height: 80,
  displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: 1000,
};

export function makeTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1', observationGeneration: 4, providerIdentity: identity,
    kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
    targetRect: { ...rect }, approachAnchor: null, observedAt: 1000, expiresAt: 5000, ...overrides,
  };
}

export const target = makeTarget();

export function begin(controller: ApproachController, overrides: Partial<ApproachBeginInput> = {}): ApproachDecision {
  return controller.begin({ target, approach: baseApproach, context, movement, ...overrides });
}

export function matchingPosition(decision: { plan: ApproachDecision['plan'] }): ApproachWindowPosition {
  const plan = decision.plan;
  if (!plan || plan.status !== 'reachable' || !plan.anchor) throw new Error('expected reachable plan');
  const { anchor } = plan;
  return {
    x: anchor.x - petSize.width / 2, y: anchor.y - petSize.height,
    width: petSize.width, height: petSize.height,
    displayId: anchor.displayId, geometryVersion: anchor.geometryVersion,
  };
}

export function kinds(decision: { intents: readonly { kind: string }[] }): string[] {
  return decision.intents.map((intent) => intent.kind);
}
