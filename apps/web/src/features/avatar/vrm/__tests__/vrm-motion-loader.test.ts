import { describe, expect, it, vi } from 'vitest';

const apiGet = vi.fn();
vi.mock('@/lib/api/client', () => ({
  apiGet: (...args: unknown[]) => apiGet(...args),
  getManagedToken: () => null,
}));
vi.mock('@pixiv/three-vrm-animation', () => ({
  createVRMAnimationClip: () => ({
    name: 'clip',
    duration: 1,
    tracks: [
      { name: 'Normalized_root.position' },
      { name: 'Normalized_DEF-Left_leg.quaternion' },
      { name: 'Normalized_DEF-Left_knee.quaternion' },
      { name: 'Normalized_DEF-Left_ankle.quaternion' },
      { name: 'Normalized_DEF-Left_toe.quaternion' },
      { name: 'Normalized_DEF-Left_arm.quaternion' },
      { name: 'Normalized_DEF-Left_wrist.quaternion' },
      { name: 'Normalized_DEF-IndexFinger1_L.quaternion' },
    ],
  }),
}));

import { loadMotionPool } from '../vrm-motion-loader';

function fakeLoader(files = 1) {
  const loadAsync = vi.fn(async (_url: string) => ({
    userData: { vrmAnimations: Array.from({ length: files }, () => ({})) },
  }));
  return { loader: { loadAsync } as never, loadAsync };
}

const NODE_BY_BONE: Record<string, string> = {
  leftUpperLeg: 'Normalized_DEF-Left_leg',
  leftLowerLeg: 'Normalized_DEF-Left_knee',
  leftFoot: 'Normalized_DEF-Left_ankle',
  leftToes: 'Normalized_DEF-Left_toe',
  leftHand: 'Normalized_DEF-Left_wrist',
  rightHand: 'Normalized_DEF-Right_wrist',
  leftIndexProximal: 'Normalized_DEF-IndexFinger1_L',
};

const vrm = {
  humanoid: {
    getNormalizedBoneNode: (bone: string) =>
      NODE_BY_BONE[bone] ? { name: NODE_BY_BONE[bone] } : null,
  },
};

function importedMotion(fileRef: string, performance?: Record<string, unknown>) {
  return {
    id: `row-${fileRef}`, name: fileRef, fileRef, byteLength: 10,
    segment: 'single', mood: 'normal', createdAt: '2026-01-01T00:00:00.000Z',
    ...(performance ? { performance } : {}),
  };
}

const approvedIdle = {
  sourceKind: 'vrma', usage: 'idle', distribution: 'user-import',
  reviewStatus: 'approved', access: ['idlePool'], loopQuality: 'seamless',
  rigCompatibility: { vrm0: 'unknown', vrm1: 'dynamic-passed', live2d: 'unknown' },
  license: {
    id: 'CC0-1.0', commercial: 'yes', modification: 'yes', redistribution: 'yes',
  },
};

describe('动作池装载（M4 舞台待机）', () => {
  it('自动轮播排除 unknown/story，只加载通过 idlePool 门的导入动作', async () => {
    apiGet.mockReset();
    apiGet.mockResolvedValue({
      selectedId: null,
      motions: [
        importedMotion('unknown.vrma'),
        importedMotion('story.vrma', {
          ...approvedIdle, usage: 'story', reviewStatus: 'dynamic-passed',
          access: ['story'], loopQuality: 'not-applicable',
        }),
        importedMotion('idle.vrma', approvedIdle),
      ],
    });
    const { loader, loadAsync } = fakeLoader();

    const entries = await loadMotionPool(loader, vrm as never, { rig: 'vrm1' });

    expect(loadAsync.mock.calls.map(([url]) => url)).toEqual([
      '/motions/daiji.vrma',
      '/api/motions/idle.vrma/file',
    ]);
    expect(entries.map((entry) => entry.name)).toEqual(['daiji', 'idle.vrma']);
  });

  it('用户显式选择的当前待机仍优先加载，不被自动候选门误删', async () => {
    apiGet.mockReset();
    apiGet.mockResolvedValue({
      selectedId: 'motion:chosen.vrma',
      motions: [importedMotion('chosen.vrma'), importedMotion('idle.vrma', approvedIdle)],
    });
    const { loader, loadAsync } = fakeLoader();

    await loadMotionPool(loader, vrm as never, { rig: 'vrm1' });

    expect(loadAsync.mock.calls.map(([url]) => url)).toEqual([
      '/api/motions/chosen.vrma/file',
      '/api/motions/idle.vrma/file',
      '/motions/daiji.vrma',
    ]);
  });

  it('未提供实际 rig 时自动候选 fail closed，显式选择仍可加载', async () => {
    apiGet.mockReset();
    apiGet.mockResolvedValue({
      selectedId: 'motion:chosen.vrma',
      motions: [importedMotion('chosen.vrma'), importedMotion('idle.vrma', approvedIdle)],
    });
    const { loader, loadAsync } = fakeLoader();

    await loadMotionPool(loader, vrm as never);

    expect(loadAsync.mock.calls.map(([url]) => url)).toEqual([
      '/api/motions/chosen.vrma/file',
      '/motions/daiji.vrma',
    ]);
  });

  it('瞬时加载失败自动重试一次：daiji 首次失败后仍入池，不再静默得到空动作池', async () => {
    apiGet.mockReset();
    const loadAsync = vi
      .fn()
      .mockRejectedValueOnce(new Error('network blip'))
      .mockResolvedValue({ userData: { vrmAnimations: [{}] } });
    const entries = await loadMotionPool({ loadAsync } as never, vrm as never, { builtinOnly: true });
    expect(loadAsync).toHaveBeenCalledTimes(2);
    expect(entries).toHaveLength(1);
    expect(entries[0]?.name).toBe('daiji');
  });

  it('builtinOnly 只加载内置 daiji，并按 humanoid 映射剔除腿脚/手指轨道', async () => {
    apiGet.mockReset();
    const { loader, loadAsync } = fakeLoader();

    const entries = await loadMotionPool(loader, vrm as never, { builtinOnly: true });

    expect(apiGet).not.toHaveBeenCalled();
    expect(loadAsync).toHaveBeenCalledTimes(1);
    expect(loadAsync).toHaveBeenCalledWith('/motions/daiji.vrma');
    expect(entries).toHaveLength(1);
    expect(entries[0]?.name).toBe('daiji');
    expect(entries[0]?.clip.name).toBe('stage-idle');
    expect(entries[0]?.clip.tracks.map((track) => track.name)).toEqual([
      'Normalized_root.position',
      'Normalized_DEF-Left_arm.quaternion',
      'Normalized_DEF-Left_wrist.quaternion',
    ]);
  });
});
