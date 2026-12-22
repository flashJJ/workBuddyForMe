/** 指示器 hook 测试夹具（批次 20 从 target-indicator-hook.test.tsx 外提，守 260 行预警） */
import { renderHook } from '@testing-library/react';
import type { ApproachStateSnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import {
  useTargetIndicator,
  type IndicatorCandidate,
  type TargetIndicatorActions,
  type UseTargetIndicatorOptions,
} from '../..';

export const BASE_TIME = 1_700_000_000_000;
export const viewport = { width: 270, height: 480 };
export const context: PetSpatialContext = {
  windowGeneration: 3, x: 100, y: 100, width: 270, height: 480,
  displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, observedAt: BASE_TIME,
};
export const rect = {
  space: 'dipGlobal' as const, x: 200, y: 250, width: 120, height: 80,
  displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: BASE_TIME,
};

export function makeTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1', observationGeneration: 4,
    providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
    kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
    targetRect: { ...rect }, approachAnchor: null,
    observedAt: BASE_TIME, expiresAt: BASE_TIME + 5000, ...overrides,
  };
}

export function makeSnapshot(overrides: Partial<ApproachStateSnapshot> = {}): ApproachStateSnapshot {
  return {
    phase: 'indicating', epoch: 1, sessionId: 'target-1@4:s1', activityId: 'activity-1:s1',
    target: makeTarget(), plan: null, indication: null, movementId: 'roam-1:s1',
    windowGeneration: 3, lastPosition: null, stopReason: null, intents: [], ...overrides,
  };
}

export function makeCandidate(id: string, x: number): IndicatorCandidate {
  return {
    candidateId: id, labelSummary: `候选 ${id}`, confidence: 0.8,
    target: makeTarget({ targetId: `target-${id}`, targetRect: { ...rect, x } }),
  };
}

export type HookProps = {
  snapshot: ApproachStateSnapshot | null; generation?: number;
  candidates?: readonly IndicatorCandidate[];
  origin?: UseTargetIndicatorOptions['origin']; gate?: UseTargetIndicatorOptions['gate'];
};

export function setup(actions: TargetIndicatorActions, initial: HookProps) {
  return renderHook(
    (props: HookProps) => useTargetIndicator({
      snapshot: props.snapshot,
      generation: props.generation ?? 1,
      spatialContext: context,
      viewport,
      candidates: props.candidates,
      origin: props.origin,
      gate: props.gate,
      actions,
    }),
    { initialProps: initial },
  );
}
