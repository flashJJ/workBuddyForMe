// @vitest-environment jsdom
import { act, cleanup, renderHook } from '@testing-library/react';
import * as React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ApproachBeginInput, SpatialTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';
import { usePetApproachAttention } from '../../approach/use-pet-approach-attention';
import {
  deriveIndicatorSessionKey,
  mergeExternalGateSignals,
  useExternalIndicatorSignals,
  useTargetIndicator,
  type IndicatorInvalidationReason,
} from '..';

const BASE_TIME = 1_700_000_000_000;
const REASONS = ['occluded', 'window-closed', 'scroll-gone', 'user-clicked-elsewhere'] as const;
const viewport = { width: 270, height: 480 };
const context: PetSpatialContext = {
  windowGeneration: 3, x: 100, y: 100, width: 270, height: 480,
  displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5, observedAt: BASE_TIME,
};
const rect = {
  space: 'dipGlobal' as const, x: 200, y: 250, width: 120, height: 80,
  displayId: 'd1', scaleFactor: 1.5, geometryVersion: 7, observedAt: BASE_TIME,
};

function makeTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1', observationGeneration: 4,
    providerIdentity: { provider: 'uia', windowHandle: '0xA', processId: 42, uiaPath: 'window/button' },
    kind: 'button', verificationState: 'verified', actionable: true, confidence: 0.95,
    targetRect: { ...rect }, approachAnchor: null,
    observedAt: BASE_TIME, expiresAt: BASE_TIME + 5000, ...overrides,
  };
}

function makeRequest(): ApproachBeginInput {
  return {
    target: makeTarget(),
    approach: {
      display: {
        displayId: 'd1', geometryVersion: 7, scaleFactor: 1.5,
        workAreaDip: { x: 0, y: 0, width: 1920, height: 1040 },
      },
      petSize: { width: 271, height: 480 },
      roamingAllowed: true,
    },
    context: {
      intentId: 'intent-1', actorId: 'actor:xuetuan', activityId: 'activity-1',
      generation: 3, createdAt: BASE_TIME - 200, now: BASE_TIME,
    },
    movement: { movementId: 'roam-1', windowGeneration: 3 },
  };
}

function useApproachHarness() {
  const approach = usePetApproachAttention({ modelId: 'haru', now: () => BASE_TIME });
  const sessionKey = deriveIndicatorSessionKey(approach.snapshot, approach.generation);
  const invalidateRef = React.useRef<((reason: IndicatorInvalidationReason) => void) | null>(null);
  const external = useExternalIndicatorSignals({
    sessionKey,
    onInvalidate: (reason) => invalidateRef.current?.(reason),
  });
  const indicator = useTargetIndicator({
    snapshot: approach.snapshot,
    generation: approach.generation,
    spatialContext: context,
    viewport,
    origin: 'user-request',
    gate: mergeExternalGateSignals({}, external.gateSignals),
    actions: { onCancel: ({ reason }) => { approach.cancel(reason); } },
  });
  invalidateRef.current = indicator.invalidate;
  return { approach, external, indicator, sessionKey };
}

beforeEach(() => {
  vi.useFakeTimers();
  vi.setSystemTime(BASE_TIME);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
});

describe('v7.9 Task 6 外部失效经 onCancel 清理 approach attention', () => {
  it('四类外部失效原因均同时清理指示 view/timer 与 approach attentionTarget，旧信号不复活', () => {
    for (const reason of REASONS) {
      const harness = renderHook(() => useApproachHarness());
      expect(harness.result.current.approach.attentionTarget).toBeNull();
      expect(harness.result.current.indicator.view).toBeNull();
      act(() => { harness.result.current.approach.begin(makeRequest()); });
      expect(harness.result.current.approach.attentionTarget).not.toBeNull();
      expect(harness.result.current.approach.phase).toBe('approaching');
      expect(harness.result.current.indicator.view).not.toBeNull();
      expect(vi.getTimerCount()).toBe(1);
      const sessionKey = harness.result.current.sessionKey!;
      expect(sessionKey).not.toBeNull();

      act(() => {
        expect(harness.result.current.external.ingest({
          type: 'invalidation', sessionKey, reason,
        })).toBe(true);
      });
      expect(harness.result.current.approach.attentionTarget).toBeNull();
      expect(harness.result.current.approach.phase).toBe('stopped');
      expect(harness.result.current.indicator.view).toBeNull();
      expect(harness.result.current.indicator.geometry).toBeNull();
      expect(harness.result.current.indicator.promptPlacement).toBeNull();
      expect(vi.getTimerCount()).toBe(0);

      act(() => {
        expect(harness.result.current.external.ingest({
          type: 'invalidation', sessionKey, reason: 'scroll-gone',
        })).toBe(false);
      });
      expect(harness.result.current.approach.attentionTarget).toBeNull();
      expect(harness.result.current.indicator.view).toBeNull();
      harness.unmount();
      expect(vi.getTimerCount()).toBe(0);
    }
  });
});
