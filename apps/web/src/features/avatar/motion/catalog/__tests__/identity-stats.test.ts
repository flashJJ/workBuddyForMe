import { describe, expect, it } from 'vitest';
import {
  findCatalogReferences,
  projectUnifiedMotionCatalog,
  resolveCatalogReference,
} from '../index';
import { SHA_A, SHA_B, descriptor, legacyRow } from './fixtures';

describe('A2 身份、去重与统计', () => {
  it('同 ID/legacy 兼容合并，保留旧 ID；同 SHA 改名也只计一次', () => {
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      descriptors: [
        descriptor({ id: 'vrma:canonical', legacyIds: ['motion:same.vrma'], checksum: SHA_A }),
        descriptor({ id: 'vrma:renamed', legacyIds: [], checksum: SHA_A }),
      ],
      rig: 'vrm1',
    });
    expect(catalog.entries).toHaveLength(1);
    expect(catalog.duplicateCount).toBe(1);
    expect(catalog.entries[0]!.legacyIds).toContain('motion:same.vrma');
    expect(resolveCatalogReference(catalog, 'vrma:renamed')?.id).toBe('vrma:canonical');
    expect(resolveCatalogReference(catalog, 'motion:same.vrma')?.id).toBe('vrma:canonical');
    expect(catalog.stats.total).toBe(1);
    expect(catalog.stats.duplicateCount).toBe(1);
  });

  it('同 ID 不同 SHA 保留两条并标记冲突，catalogKey 使用完整 SHA 而非截断前缀', () => {
    const checksumA = 'a'.repeat(12) + '1'.repeat(52);
    const checksumB = 'a'.repeat(12) + '2'.repeat(52);
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      descriptors: [
        descriptor({ id: 'vrma:same-name', checksum: checksumA }),
        descriptor({ id: 'vrma:same-name', checksum: checksumB }),
      ],
      rig: 'vrm1',
    });
    expect(catalog.entries).toHaveLength(2);
    expect(catalog.entries.map((entry) => entry.catalogKey)).toEqual([
      `vrma:same-name#${checksumA}`,
      `vrma:same-name#${checksumB}`,
    ]);
    for (const entry of catalog.entries) {
      expect(entry.issues).toContain('identity-conflict');
      expect(entry.playability.preview).toEqual({ ok: false, reason: 'metadata-conflict' });
    }
    expect(resolveCatalogReference(catalog, 'vrma:same-name')).toBeUndefined();
    expect(findCatalogReferences(catalog, 'vrma:same-name')).toHaveLength(2);
  });

  it('特殊原始 ID 与 SHA 后缀相撞时仍保证 catalogKey 全局唯一', () => {
    const prefixedId = `vrma:same#${SHA_A}`;
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      descriptors: [
        descriptor({ id: prefixedId, legacyIds: [], checksum: undefined }),
        descriptor({ id: 'vrma:same', legacyIds: [], checksum: SHA_A }),
        descriptor({ id: 'vrma:same', legacyIds: [], checksum: SHA_B }),
      ],
    });
    expect(catalog.entries).toHaveLength(3);
    const keys = catalog.entries.map((entry) => entry.catalogKey);
    expect(new Set(keys).size).toBe(3);
    expect(keys).toContain(prefixedId);
  });

  it('同 SHA 与同 ID 的传递合并不受输入顺序影响', () => {
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      descriptors: [
        descriptor({ id: 'vrma:x', legacyIds: [], checksum: undefined }),
        descriptor({ id: 'vrma:y', legacyIds: [], checksum: SHA_A }),
        descriptor({ id: 'vrma:x', legacyIds: [], checksum: SHA_A }),
      ],
    });
    expect(catalog.entries).toHaveLength(1);
    expect(catalog.duplicateCount).toBe(2);
    expect(catalog.entries[0]).toMatchObject({ id: 'vrma:x', checksum: SHA_A });
  });

  it('同名不同 fileRef 且无 SHA 不合并；仅 name 相同也不合并', () => {
    const legacy = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [
        legacyRow({ fileRef: 'a.vrma', name: '同名' }),
        legacyRow({ fileRef: 'b.vrma', name: '同名' }),
      ],
    });
    expect(legacy.entries).toHaveLength(2);
    expect(legacy.duplicateCount).toBe(0);

    const explicit = projectUnifiedMotionCatalog({
      motions: [],
      entries: [
        { id: 'behavior.same', name: '同名', sourceKind: 'behavior' },
        { id: 'pose.same', name: '同名', sourceKind: 'pose' },
      ],
    });
    expect(explicit.entries).toHaveLength(2);
  });

  it('同 SHA 跨 distribution/sourceKind 不互相吞并或提升权限', () => {
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      descriptors: [
        descriptor({ id: 'vrma:local', distribution: 'local-trial', checksum: SHA_A }),
        descriptor({ id: 'vrma:user', distribution: 'user-import', checksum: SHA_A }),
      ],
    });
    expect(catalog.entries).toHaveLength(2);
    expect(catalog.stats.byDistribution['local-trial']).toBe(1);
    expect(catalog.stats.byDistribution['user-import']).toBe(1);
  });

  it('统计按 sourceKind/distribution/reviewStatus/playability 分类，不冒充新增 VRMA 取得数', () => {
    const catalog = projectUnifiedMotionCatalog({
      motions: [{ id: 'motion.test', durationMs: 100, keys: [{ at: 0, pose: 'pose.test' }] }],
      descriptors: [descriptor()],
      motionAssets: [legacyRow()],
      entries: [{ id: 'behavior.test', sourceKind: 'behavior', usage: 'interaction' }],
      rig: 'vrm1',
    });
    expect(catalog.stats.total).toBe(4);
    expect(catalog.stats.bySourceKind).toMatchObject({ procedural: 1, vrma: 2, behavior: 1 });
    expect(catalog.stats.byDistribution).toMatchObject({
      builtin: 1, 'local-trial': 1, 'user-import': 1, unknown: 1,
    });
    expect(catalog.stats.byReviewStatus).toMatchObject({ acquired: 2, 'dynamic-passed': 1, candidate: 1 });
    expect(catalog.stats.playableByAccess.preview).toBe(1);
    expect(catalog.stats.playableByAccess.story).toBe(1);
    expect(catalog.stats.playableByAccess.idlePool).toBe(0);
    // 仅描述符的 vrma 目录条目，不等于“新增取得/独立文件”指标。
    expect(catalog.stats.bySourceKind.vrma).toBe(2);
    expect('acquiredVrmaCount' in catalog.stats).toBe(false);
  });
});
