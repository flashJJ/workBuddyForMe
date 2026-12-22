import { describe, expect, it } from 'vitest';
import { projectUnifiedMotionCatalog } from '../index';
import { descriptor, fullLicense } from './fixtures';
describe('A2 preview/story/idlePool 门', () => {
  const rig = 'vrm1' as const;

  it('动态通过的 gesture 可 preview/story，但不能进 idlePool', () => {
    const catalog = projectUnifiedMotionCatalog({
      motions: [], descriptors: [descriptor({ access: ['preview', 'story', 'idlePool'] })], rig,
    });
    const entry = catalog.entries[0]!;
    expect(entry.playability.preview).toEqual({ ok: true, reason: 'allowed' });
    expect(entry.playability.story).toEqual({ ok: true, reason: 'allowed' });
    expect(entry.playability.idlePool).toMatchObject({ ok: false, reason: 'usage' });
  });

  it('load-passed 不能进 story；idlePool 还需 approved 与合格循环', () => {
    const loaded = projectUnifiedMotionCatalog({
      motions: [], descriptors: [descriptor({
        usage: 'idle', reviewStatus: 'load-passed',
        rigCompatibility: { vrm1: 'load-passed' }, loopQuality: 'seamless',
        access: ['preview', 'story', 'idlePool'],
      })], rig,
    }).entries[0]!;
    expect(loaded.playability.preview.ok).toBe(true);
    expect(loaded.playability.story).toMatchObject({ reason: 'review-required' });
    expect(loaded.playability.idlePool).toMatchObject({ reason: 'review-required' });

    const dynamic = projectUnifiedMotionCatalog({
      motions: [], descriptors: [descriptor({
        usage: 'idle', loopQuality: 'unknown', access: ['idlePool'],
      })], rig,
    }).entries[0]!;
    expect(dynamic.playability.idlePool).toMatchObject({ reason: 'review-required' });

    const approvedUnknownLoop = projectUnifiedMotionCatalog({
      motions: [], descriptors: [descriptor({
        usage: 'idle', reviewStatus: 'approved', loopQuality: 'unknown', access: ['idlePool'],
      })], rig,
    }).entries[0]!;
    expect(approvedUnknownLoop.playability.idlePool).toMatchObject({ reason: 'loop-quality' });
  });

  it('story/idlePool 的 unknown/denied 许可不可用；未提供 rig 不猜可播放', () => {
    const unknownLicense = projectUnifiedMotionCatalog({
      motions: [], descriptors: [descriptor({
        usage: 'idle', reviewStatus: 'approved', loopQuality: 'seamless', access: ['story', 'idlePool'],
        license: { id: 'unknown', commercial: 'unknown', modification: 'unknown', redistribution: 'unknown' },
      })], rig,
    }).entries[0]!;
    expect(unknownLicense.playability.story).toEqual({ ok: false, reason: 'license-unknown' });
    expect(unknownLicense.playability.idlePool).toEqual({ ok: false, reason: 'license-unknown' });

    const denied = projectUnifiedMotionCatalog({
      motions: [], descriptors: [descriptor({
        license: { ...fullLicense, commercial: 'no' },
      })], rig,
    }).entries[0]!;
    expect(denied.playability.story).toEqual({ ok: false, reason: 'license-denied' });

    const noRig = projectUnifiedMotionCatalog({ motions: [], descriptors: [descriptor()] }).entries[0]!;
    expect(noRig.playability.preview).toEqual({ ok: false, reason: 'rig-unknown' });
  });

  it('完整 builtin/approved/许可/指纹/来源证据可打包，缺任一证据则拒绝', () => {
    const builtin = projectUnifiedMotionCatalog({
      motions: [],
      descriptors: [descriptor({ distribution: 'builtin', reviewStatus: 'approved' })],
      rig,
    }).entries[0]!;
    expect(builtin.bundle).toEqual({ ok: true, reason: 'allowed' });

    const noChecksum = projectUnifiedMotionCatalog({
      motions: [],
      descriptors: [descriptor({ distribution: 'builtin', reviewStatus: 'approved', checksum: undefined })],
      rig,
    }).entries[0]!;
    expect(noChecksum.bundle).toMatchObject({ ok: false, reason: 'checksum-missing' });
  });

  it('用户导入与本地试播不能借目录投影进入 builtin 打包', () => {
    for (const distribution of ['user-import', 'local-trial'] as const) {
      const entry = projectUnifiedMotionCatalog({
        motions: [], descriptors: [descriptor({ distribution, reviewStatus: 'approved' })], rig,
      }).entries[0]!;
      expect(entry.bundle).toMatchObject({ ok: false, reason: 'distribution' });
    }
  });
});
