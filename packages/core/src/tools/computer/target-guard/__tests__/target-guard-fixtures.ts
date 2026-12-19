import type {
  DisplayGeometry,
  DisplayGeometrySnapshot,
  ProviderIdentity,
  SpatialRect,
  SpatialTarget,
} from '@wbfm/shared/schemas';
import type { ObservedActionTarget } from '../action-target-types';

export const NOW = 5_000;
export const DISPLAY_ID = 'D1';
export const GEOMETRY_VERSION = 7;
export const SCALE = 2;

export const uiaIdentity: ProviderIdentity = {
  provider: 'uia',
  windowHandle: '100',
  processId: 42,
  uiaPath: 'RuntimeId:btn-1',
};
export const browserIdentity: ProviderIdentity = {
  provider: 'browser-dom',
  runId: 'run-1',
  frameId: 'frame-1',
  elementRef: 'el-5',
  pageGeneration: 3,
};

/** 副屏负原点：physical (-1920..0, 0..1080)，DIP (-960..0, 0..540)，scale 2。 */
export const display: DisplayGeometry = {
  displayId: DISPLAY_ID,
  geometryVersion: GEOMETRY_VERSION,
  scaleFactor: SCALE,
  boundsPhysical: { x: -1920, y: 0, width: 1920, height: 1080 },
  workAreaPhysical: { x: -1920, y: 0, width: 1920, height: 1080 },
  boundsDip: { x: -960, y: 0, width: 960, height: 540 },
  isPrimary: false,
  observedAt: 1_000,
};
export const displaysSnapshot: DisplayGeometrySnapshot = {
  geometryVersion: GEOMETRY_VERSION,
  displays: [display],
  observedAt: 1_000,
};

export const physicalRect: SpatialRect = {
  space: 'physicalGlobal',
  x: -1800,
  y: 100,
  width: 80,
  height: 40,
  displayId: DISPLAY_ID,
  scaleFactor: SCALE,
  geometryVersion: GEOMETRY_VERSION,
  observedAt: 1_000,
};
export const dipRect: SpatialRect = {
  space: 'dipGlobal',
  x: -900,
  y: 100,
  width: 40,
  height: 20,
  displayId: DISPLAY_ID,
  scaleFactor: SCALE,
  geometryVersion: GEOMETRY_VERSION,
  observedAt: 1_000,
};

export function makeTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return {
    targetId: 'target-1',
    observationGeneration: 2,
    providerIdentity: uiaIdentity,
    kind: 'button',
    verificationState: 'verified',
    actionable: false,
    confidence: 0.8,
    targetRect: physicalRect,
    approachAnchor: null,
    observedAt: 1_000,
    expiresAt: 10_000,
    ...overrides,
  };
}

export function makeObserved(overrides: Partial<ObservedActionTarget> = {}): ObservedActionTarget {
  return {
    providerIdentity: uiaIdentity,
    kind: 'button',
    verificationState: 'verified',
    rect: physicalRect,
    visible: true,
    foreground: true,
    windowState: 'normal',
    observedAt: NOW,
    expiresAt: NOW + 10_000,
    ...overrides,
  };
}

export function makeBrowserTarget(overrides: Partial<SpatialTarget> = {}): SpatialTarget {
  return makeTarget({
    targetId: 'target-b',
    providerIdentity: browserIdentity,
    kind: 'button',
    ...overrides,
  });
}

export function makeBrowserObserved(overrides: Partial<ObservedActionTarget> = {}): ObservedActionTarget {
  return makeObserved({
    providerIdentity: browserIdentity,
    kind: 'button',
    windowState: 'unknown',
    foreground: undefined,
    browser: {
      runId: 'run-1',
      frameId: 'frame-1',
      pageGeneration: 3,
      elementRef: 'el-5',
      coordinateMapping: 'screen',
    },
    ...overrides,
  });
}
