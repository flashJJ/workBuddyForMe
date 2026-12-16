import { describe, expect, it } from 'vitest';
import {
  attentionTargetSchema,
  displayGeometrySnapshotSchema,
  orientationFrameSchema,
  spatialPointSchema,
  spatialTargetSchema,
  summarizeSpatialTarget,
  type DisplayGeometry,
  type SpatialTarget,
} from '../../../index';

const display: DisplayGeometry = {
  displayId: 'screen-secondary',
  geometryVersion: 7,
  scaleFactor: 1.5,
  boundsPhysical: { x: -1920, y: 0, width: 1920, height: 1080 },
  workAreaPhysical: { x: -1920, y: 0, width: 1920, height: 1040 },
  boundsDip: { x: -1280, y: 0, width: 1280, height: 720 },
  isPrimary: false,
  observedAt: 1000,
};

const uiaIdentity = {
  provider: 'uia' as const,
  windowHandle: '0x000A0B',
  processId: 4242,
  uiaPath: 'window/button/3',
};

function target(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1',
    observationGeneration: 3,
    providerIdentity: uiaIdentity,
    kind: 'button',
    verificationState: 'verified',
    actionable: true,
    confidence: 0.92,
    targetRect: {
      space: 'physicalGlobal', x: -900, y: 120, width: 80, height: 32,
      displayId: display.displayId, scaleFactor: 1.5, geometryVersion: 7, observedAt: 1000,
    },
    approachAnchor: {
      space: 'dipGlobal', x: -600, y: 700,
      displayId: display.displayId, scaleFactor: 1.5, geometryVersion: 7, observedAt: 1000,
    },
    observedAt: 1000,
    expiresAt: 5000,
    ...overrides,
  };
}

describe('spatial geometry contracts', () => {
  it('accepts negative global display origins and rejects non-finite coordinates', () => {
    const snapshot = displayGeometrySnapshotSchema.parse({
      geometryVersion: 7, observedAt: 1000, displays: [display],
    });
    expect(snapshot.displays[0]!.boundsPhysical.x).toBe(-1920);
    const point = {
      space: 'physicalGlobal', x: -12.5, y: 30, displayId: 'screen-secondary',
      scaleFactor: 1.5, geometryVersion: 7, observedAt: 1000,
    };
    expect(spatialPointSchema.parse(point).x).toBe(-12.5);
    expect(spatialPointSchema.safeParse({ ...point, x: Number.NaN }).success).toBe(false);
    expect(spatialPointSchema.safeParse({ ...point, displayId: ' ' }).success).toBe(false);
    expect(spatialPointSchema.safeParse({ ...point, geometryVersion: -1 }).success).toBe(false);
    expect(spatialPointSchema.safeParse({ ...point, space: 'screen' }).success).toBe(false);
    expect(spatialPointSchema.safeParse({ ...point, observedAt: undefined }).success).toBe(false);
    expect(spatialPointSchema.safeParse({ ...point, extra: true }).success).toBe(false);
    expect(spatialPointSchema.safeParse({
      ...point, space: 'image', imageWidth: 800, imageHeight: 600,
      sourceRect: { x: 0, y: 0, width: 1920, height: 1080 },
    }).success).toBe(true);
    expect(spatialPointSchema.safeParse({ ...point, space: 'image' }).success).toBe(false);
  });

  it('rejects duplicate displays and mixed geometry generations', () => {
    const base = { geometryVersion: 7, observedAt: 1000 };
    expect(displayGeometrySnapshotSchema.safeParse({
      ...base, displays: [display, display],
    }).success).toBe(false);
    expect(displayGeometrySnapshotSchema.safeParse({
      ...base, displays: [{ ...display, geometryVersion: 6 }],
    }).success).toBe(false);
  });
});

describe('attention and orientation contracts', () => {
  it('allows independent yaw and screen targets but rejects expired observations', () => {
    const yaw = {
      attentionId: 'look-1', generation: 2, source: 'task' as const,
      kind: 'yaw' as const, yaw: Math.PI, observedAt: 100, expiresAt: 900,
    };
    const parsedYaw = attentionTargetSchema.parse(yaw);
    expect(parsedYaw.kind).toBe('yaw');
    if (parsedYaw.kind !== 'yaw') throw new Error('expected yaw target');
    expect(parsedYaw.yaw).toBe(Math.PI);
    expect(attentionTargetSchema.safeParse({ ...yaw, expiresAt: 100 }).success).toBe(false);
    expect(attentionTargetSchema.safeParse({ ...yaw, expiresAt: null }).success).toBe(false);
    expect(attentionTargetSchema.safeParse({ ...yaw, generation: Number.MAX_SAFE_INTEGER + 1 }).success).toBe(false);
    expect(attentionTargetSchema.safeParse({ ...yaw, source: 'meeting-speaker' }).success).toBe(false);
    const frame = {
      frameId: 8, referenceFrame: 'vrm-local' as const,
      baseSceneRotationY: Math.PI, turnYaw: 0.2, sceneFacingCurrent: 0,
      sceneFacingLock: 0, swayYaw: 0.01, rootYaw: 0, delta: 0.21,
      effectiveBodyYaw: Math.PI + 0.21, parentWorldYaw: null,
      attentionYaw: 1.2, movementYaw: 0,
      propYaw: { sceneFixed: 0, bodyFollowing: null, hand: 'bone-world' as const },
    };
    expect(orientationFrameSchema.parse(frame).frameId).toBe(8);
    expect(orientationFrameSchema.safeParse({ ...frame, sceneFacingLock: 2 }).success).toBe(false);
  });
});

describe('spatial target identity and action gates', () => {
  it('requires provider-specific identity', () => {
    expect(spatialTargetSchema.safeParse(target()).success).toBe(true);
    expect(spatialTargetSchema.safeParse(target({
      providerIdentity: { provider: 'browser-dom', runId: 'r1' } as never,
    })).success).toBe(false);
    expect(spatialTargetSchema.safeParse(target({
      providerIdentity: { ...uiaIdentity, processId: 0 },
    })).success).toBe(false);
  });

  it('blocks actionable unverified, unlocated, stale or expired targets', () => {
    expect(spatialTargetSchema.safeParse(target({ verificationState: 'needs_confirmation' })).success).toBe(false);
    expect(spatialTargetSchema.safeParse(target({ targetRect: null })).success).toBe(false);
    expect(spatialTargetSchema.safeParse(target({ expiresAt: 1000 })).success).toBe(false);
    expect(spatialTargetSchema.safeParse(target({
      verificationState: 'unlocated', actionable: false, targetRect: null, approachAnchor: null,
    })).success).toBe(true);
    expect(spatialTargetSchema.safeParse(target({
      verificationState: 'unverified', actionable: false,
    })).success).toBe(true);
    expect(spatialTargetSchema.safeParse(target({
      verificationState: 'unverified', actionable: true,
    })).success).toBe(false);
  });

  it('rejects an approach anchor from another display generation', () => {
    const valid = target();
    expect(spatialTargetSchema.safeParse(valid).success).toBe(true);
    expect(spatialTargetSchema.safeParse(target({
      approachAnchor: { ...valid.approachAnchor!, geometryVersion: 6 },
    })).success).toBe(false);
  });

  it('summarizes only whitelisted diagnostics and is stable', () => {
    const item = target();
    const first = summarizeSpatialTarget(item);
    const second = summarizeSpatialTarget(item);
    expect(first).toEqual(second);
    expect(first.digest).toMatch(/^fnv1a32:[a-f0-9]{8}$/);
    const serialized = JSON.stringify(first);
    for (const forbidden of [display.displayId, '0x000A0B', '4242', 'window/button/3', 'target-1', '/private/', 'secret']) {
      expect(serialized).not.toContain(forbidden);
    }
  });
});
