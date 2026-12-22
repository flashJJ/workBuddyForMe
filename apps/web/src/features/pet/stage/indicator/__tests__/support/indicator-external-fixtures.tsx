import { cleanup, renderHook } from '@testing-library/react';
import * as React from 'react';
import { afterEach, beforeEach, vi } from 'vitest';
import type { ApproachStateSnapshot, SpatialTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import {
  deriveIndicatorSessionKey, mergeExternalGateSignals, useExternalIndicatorSignals, useTargetIndicator,
  type IndicatorInvalidationReason, type IndicatorOrigin, type TargetIndicatorActions,
  type UseTargetIndicatorOptions,
} from '../..';

export const BASE_TIME = 1_700_000_000_000;
export const REASONS = ['occluded', 'window-closed', 'scroll-gone', 'user-clicked-elsewhere'] as const;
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

export interface HarnessProps {
  snapshot: ApproachStateSnapshot | null;
  generation?: number;
  origin?: IndicatorOrigin;
  baseGate?: UseTargetIndicatorOptions['gate'];
  gateSignals?: unknown;
  onCancel?: TargetIndicatorActions['onCancel'];
  subscribe?: (emit: (raw: unknown) => void) => (() => void) | void;
}

function useHarness(props: HarnessProps) {
  const generation = props.generation ?? 1;
  const sessionKey = deriveIndicatorSessionKey(props.snapshot, generation);
  const invalidateRef = React.useRef<((reason: IndicatorInvalidationReason) => void) | null>(null);
  const external = useExternalIndicatorSignals({
    sessionKey,
    onInvalidate: (reason) => invalidateRef.current?.(reason),
    gateSignals: props.gateSignals,
    subscribe: props.subscribe,
  });
  const indicator = useTargetIndicator({
    snapshot: props.snapshot,
    generation,
    spatialContext: context,
    viewport,
    origin: props.origin,
    gate: mergeExternalGateSignals(props.baseGate ?? {}, external.gateSignals),
    actions: { onCancel: props.onCancel },
  });
  invalidateRef.current = indicator.invalidate;
  return { indicator, external, sessionKey };
}

export function setup(initial: HarnessProps) {
  return renderHook((props: HarnessProps) => useHarness(props), { initialProps: initial });
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE_TIME);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});
