import { describe, expect, it } from 'vitest';
import { MOTIONS } from '@wbfm/motion/motions';
import {
  parseLegacyMotionId,
  projectUnifiedMotionCatalog,
  resolveLegacyCatalogId,
} from '../index';
import { SHA_A, SHA_B, descriptor, fullLicense, legacyRow } from './fixtures';

describe('A2 旧 motion ID 与旧记录', () => {
  it('保留 motion:<fileRef> 与 parseMotionId 语义，120 字符 fileRef 也不截断', () => {
    const fileRef = 'x'.repeat(120);
    const catalog = projectUnifiedMotionCatalog({
      motions: [], motionAssets: [legacyRow({ fileRef })], rig: 'vrm1',
    });
    const id = `motion:${fileRef}`;
    expect(id).toHaveLength(127);
    expect(catalog.entries[0]).toMatchObject({ id, fileRef, sourceKind: 'vrma' });
    expect(parseLegacyMotionId(id)).toBe(fileRef);
    expect(parseLegacyMotionId('motion:')).toBeNull();
    expect(parseLegacyMotionId('motion.nod')).toBeNull();
    expect(resolveLegacyCatalogId(catalog, id)?.id).toBe(id);
  });

  it('B2 canonicalId 存在时仍自动保留旧 motion:<fileRef> 别名', () => {
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [legacyRow({ canonicalId: 'vrma:stable-id' })],
    });
    expect(resolveLegacyCatalogId(catalog, 'motion:motion-old.vrma')?.id).toBe('vrma:stable-id');
  });

  it('旧记录缺新列时安全保守：user-import/acquired/unknown，不开 preview/story/idlePool', () => {
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [legacyRow({
        usage: null, access: null, sourceKind: null, distribution: null,
        reviewStatus: null, license: null, rigCompatibility: null, checksum: null,
      })],
      rig: 'vrm1',
    });
    const entry = catalog.entries[0]!;
    expect(entry).toMatchObject({
      sourceKind: 'vrma', usage: 'unknown', distribution: 'user-import',
      reviewStatus: 'acquired', metadataValid: true, access: [],
      license: { id: 'unknown', commercial: 'unknown', modification: 'unknown', redistribution: 'unknown' },
      rigCompatibility: { vrm0: 'unknown', vrm1: 'unknown', live2d: 'unknown' },
    });
    expect(entry.playability.preview).toEqual({ ok: false, reason: 'usage' });
    expect(entry.playability.story.ok).toBe(false);
    expect(entry.playability.idlePool.ok).toBe(false);
    expect(entry.bundle.ok).toBe(false);
  });

  it('默认程序化 MOTIONS 保留旧 ID、procedural/builtin 与 preview+story 范围，但不伪造动态评审', () => {
    const catalog = projectUnifiedMotionCatalog({ rig: 'vrm1' });
    expect(catalog.entries).toHaveLength(MOTIONS.length);
    const nod = resolveLegacyCatalogId(catalog, 'motion.nod')!;
    expect(nod).toMatchObject({
      id: 'motion.nod', sourceKind: 'procedural', distribution: 'builtin',
      reviewStatus: 'acquired', usage: 'unknown',
    });
    expect(nod.access).toEqual(['preview', 'story']);
    expect(nod.rigCompatibility.vrm1).toBe('unknown');
    expect(nod.playability.story.ok).toBe(false);
    expect(nod.playability.idlePool.ok).toBe(false);
  });

  it('精确 motion.nod 优先于其他 VRMA 误填的 legacy 别名', () => {
    const catalog = projectUnifiedMotionCatalog({
      motionAssets: [legacyRow({ legacyIds: ['motion.nod'] })],
      rig: 'vrm1',
    });
    expect(resolveLegacyCatalogId(catalog, 'motion.nod')?.id).toBe('motion.nod');
  });

  it('其他来源的同名 descriptor 不得抢占旧 motion:<fileRef> 播放身份', () => {
    const fileRef = 'foo.vrma';
    const legacyId = `motion:${fileRef}`;
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [legacyRow({ canonicalId: 'vrma:stable', fileRef, checksum: SHA_A })],
      descriptors: [descriptor({ id: legacyId, checksum: SHA_B })],
    });
    expect(resolveLegacyCatalogId(catalog, legacyId)?.id).toBe('vrma:stable');
  });

  it('完整 descriptor 缺 id、未知字段或非法 createdAt 必须判为无效元数据', () => {
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      descriptors: [
        descriptor({
          id: undefined, canonicalId: 'vrma:missing-id',
          legacyIds: [], checksum: 'c'.repeat(64),
        }),
        descriptor({
          id: 'vrma:unknown-field', legacyIds: [], checksum: 'd'.repeat(64), unexpected: true,
        }),
        descriptor({
          id: 'vrma:bad-created-at', legacyIds: [], checksum: 'e'.repeat(64), createdAt: 'not-a-date',
        }),
      ],
      rig: 'vrm1',
    });
    expect(catalog.entries).toHaveLength(3);
    for (const entry of catalog.entries) {
      expect(entry.metadataValid).toBe(false);
      expect(entry.playability.preview).toEqual({ ok: false, reason: 'metadata-invalid' });
    }
    expect(catalog.entries.find((entry) => entry.id === 'vrma:missing-id')?.issues.join(','))
      .toContain('id');
    expect(catalog.entries.find((entry) => entry.id === 'vrma:unknown-field')?.issues.join(','))
      .toContain('unexpected');
    expect(catalog.entries.find((entry) => entry.id === 'vrma:bad-created-at')?.issues.join(','))
      .toContain('createdAt');
  });

  it('v074 嵌套 performance 可投影，且不能覆盖外层 fileRef/checksum；坏 JSON 禁用播放', () => {
    const checksum = 'a'.repeat(64);
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [
        legacyRow({
          canonicalId: 'vrma:nested', checksum,
          performance: {
            usage: 'idle', distribution: 'user-import', reviewStatus: 'approved',
            access: ['preview'], sourceKind: 'vrma',
          },
        }),
        legacyRow({ fileRef: 'broken.vrma', performanceValid: false, performance: {} }),
      ],
      rig: 'vrm1',
    });
    const nested = catalog.entries.find((entry) => entry.id === 'vrma:nested')!;
    expect(nested).toMatchObject({
      fileRef: 'motion-old.vrma', checksum, usage: 'idle', reviewStatus: 'approved',
      distribution: 'user-import', access: ['preview'], metadataValid: true,
    });
    const broken = catalog.entries.find((entry) => entry.fileRef === 'broken.vrma')!;
    expect(broken.playability.preview).toEqual({ ok: false, reason: 'metadata-invalid' });
  });

  it('嵌套 performance 不能注入 legacyIds/checksum/fileRef；JSON 往返后缺省外层值也不能被补', () => {
    const raw = legacyRow({
      canonicalId: 'vrma:outer', checksum: undefined, fileRef: 'outer.vrma',
      performance: {
        id: 'vrma:stolen', canonicalId: 'vrma:stolen', legacyIds: ['motion:stolen.vrma'],
        checksum: SHA_B, fileRef: 'stolen.vrma', createdAt: '2020-01-01T00:00:00.000Z',
        usage: 'idle', reviewStatus: 'approved', access: ['preview'],
      },
    });
    const apiRow = JSON.parse(JSON.stringify(raw)) as Record<string, unknown>;
    const catalog = projectUnifiedMotionCatalog({ motions: [], motionAssets: [apiRow] });
    const entry = catalog.entries[0]!;
    expect(entry).toMatchObject({
      id: 'vrma:outer', fileRef: 'outer.vrma', usage: 'idle',
    });
    expect(entry.checksum).toBeUndefined();
    expect(entry.legacyIds).not.toContain('motion:stolen.vrma');
    expect(resolveLegacyCatalogId(catalog, 'motion:stolen.vrma')).toBeUndefined();
  });

  it('嵌套 performance 的 null 表示未提供，不与另一来源的有效值制造假冲突', () => {
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [legacyRow({
        canonicalId: 'vrma:nullable',
        performance: { usage: null, reviewStatus: null, access: null },
      })],
      descriptors: [descriptor({
        id: 'vrma:nullable', legacyIds: ['motion:motion-old.vrma'],
        distribution: 'user-import', usage: 'idle',
      })],
    });
    expect(catalog.entries).toHaveLength(1);
    expect(catalog.entries[0]!.issues).not.toContain('metadata-conflict');
  });

  it('坏枚举/非法 access/坏 SHA 逐字段回落并禁用播放，不拖垮整批', () => {
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      descriptors: [descriptor({
        sourceKind: 'hologram', usage: 'dance', distribution: 'bundled',
        reviewStatus: 'approved-ish', access: ['story', 'random'],
        rigCompatibility: { vrm1: 'mostly-ok' }, checksum: 'not-a-sha',
      }), descriptor({ id: 'vrma:valid', legacyIds: [], checksum: SHA_B })],
      rig: 'vrm1',
    });
    expect(catalog.entries).toHaveLength(2);
    const bad = catalog.entries.find((entry) => entry.id === 'vrma:wave')!;
    expect(bad).toMatchObject({
      sourceKind: 'vrma', usage: 'unknown', distribution: 'local-trial',
      reviewStatus: 'candidate', rigCompatibility: { vrm0: 'unknown', vrm1: 'unknown', live2d: 'unknown' },
      access: ['story'], metadataValid: false,
    });
    expect(bad.checksum).toBeUndefined();
    expect(bad.issues.join(',')).toContain('invalid-sourceKind');
    expect(bad.issues.join(',')).toContain('invalid-checksum');
    expect(bad.playability.preview).toEqual({ ok: false, reason: 'metadata-invalid' });
  });

  it('无 fileRef/空 id 的坏行只产生诊断，不影响其他记录', () => {
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [{ id: 'no-ref' }, null, legacyRow({ fileRef: 'ok.vrma' })],
    });
    expect(catalog.entries).toHaveLength(1);
    expect(catalog.diagnostics).toHaveLength(2);
  });
});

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
