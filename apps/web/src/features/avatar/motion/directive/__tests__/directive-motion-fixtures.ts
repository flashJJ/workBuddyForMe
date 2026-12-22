import { vi } from 'vitest';
import { projectUnifiedMotionCatalog, type UnifiedMotionCatalog } from '../../catalog';

const checksum = 'a'.repeat(64);

export function catalog(
  patch: Record<string, unknown> = {},
  rowPatch: Record<string, unknown> = {},
): UnifiedMotionCatalog {
  return projectUnifiedMotionCatalog({
    motions: [],
    motionAssets: [{
      id: 'row-wave',
      canonicalId: 'vrma:wave',
      fileRef: 'wave.vrma',
      checksum,
      createdAt: '2026-01-01T00:00:00.000Z',
      ...rowPatch,
      performance: {
        sourceKind: 'vrma',
        usage: 'story',
        distribution: 'local-trial',
        license: { id: 'CC0', commercial: 'yes', modification: 'yes', redistribution: 'yes' },
        durationMs: 1000,
        rigCompatibility: { vrm0: 'unknown', vrm1: 'dynamic-passed', live2d: 'unknown' },
        loopQuality: 'not-applicable',
        access: ['preview', 'story'],
        reviewStatus: 'dynamic-passed',
        ...patch,
      },
    }],
    rig: 'vrm1',
  });
}

export function loaderMock() {
  const loadAsync = vi.fn(async () => ({
    userData: { vrmAnimations: [{}] },
  }));
  return { loader: { loadAsync } as never, loadAsync };
}
