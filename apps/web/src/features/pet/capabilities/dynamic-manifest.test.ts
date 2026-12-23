import { describe, expect, it } from 'vitest';
import { projectUnifiedMotionCatalog } from '@/features/avatar/motion/catalog';
import { getPetCapabilityManifest } from './manifest';
import { withCatalogMotions } from './dynamic-manifest';

const SHA_A = 'a'.repeat(64);
const SHA_B = 'b'.repeat(64);
const license = {
  id: 'CC0-1.0', commercial: 'yes', modification: 'yes', redistribution: 'yes',
  evidenceRef: 'ledger#cc0',
};
let checksumSeed = 0;
function uniqueChecksum(): string {
  checksumSeed += 1;
  return String(checksumSeed).padStart(64, '0');
}

function asset(overrides: Record<string, unknown> = {}) {
  const id = typeof overrides.id === 'string' ? overrides.id : 'vrma:story';
  const stem = id.replace(/[^a-z0-9]+/gi, '-');
  return {
    id,
    canonicalId: id,
    legacyIds: [`motion:${stem}.vrma`],
    sourceKind: 'vrma',
    usage: 'story',
    distribution: 'user-import',
    license,
    checksum: uniqueChecksum(),
    fileRef: `${stem}.vrma`,
    durationMs: 15_767,
    rigCompatibility: { vrm0: 'unknown', vrm1: 'dynamic-passed', live2d: 'unknown' },
    loopQuality: 'not-applicable',
    access: ['story'],
    reviewStatus: 'dynamic-passed',
    sourceUrl: 'https://example.test/story.vrma',
    ...overrides,
  };
}

function manifestWith(rows: unknown[], rig: 'vrm0' | 'vrm1' | 'live2d' | null = 'vrm1') {
  const catalog = projectUnifiedMotionCatalog({ motions: [], motionAssets: rows, ...(rig ? { rig } : {}) });
  return withCatalogMotions(getPetCapabilityManifest(), { rig, catalog });
}

describe('withCatalogMotions', () => {
  it('只把当前 rig 的 story 可播放 VRMA 追加为 catalog，并重建 digest', () => {
    const before = getPetCapabilityManifest();
    const manifest = manifestWith([asset()]);
    expect(manifest.rig).toBe('vrm1');
    expect(manifest.motions.find((motion) => motion.id === 'vrma:story')).toEqual({
      id: 'vrma:story', durationMs: 15_767, loop: false, source: 'catalog',
    });
    expect(manifest.digest).not.toBe(before.digest);
    expect(manifest.motions.filter((motion) => motion.source === 'catalog')).toHaveLength(1);
  });

  it('preview、usage 未知、许可未知、rig 不兼容和评审未完成均不进入', () => {
    const rows = [
      asset({ id: 'vrma:preview', access: ['preview'] }),
      asset({ id: 'vrma:unknown-usage', usage: 'unknown' }),
      asset({ id: 'vrma:license', license: { ...license, commercial: 'unknown' } }),
      asset({ id: 'vrma:vrm0-only', rigCompatibility: { vrm1: 'incompatible' } }),
      asset({ id: 'vrma:acquired', reviewStatus: 'acquired' }),
    ];
    const manifest = manifestWith(rows);
    expect(manifest.motions.filter((motion) => motion.source === 'catalog')).toEqual([]);
  });

  it('未知 rig/Live2D 不添加；同 ID 多文件的歧义项也不添加', () => {
    expect(manifestWith([asset()], null).motions.some((motion) => motion.id === 'vrma:story')).toBe(false);
    expect(manifestWith([asset()], 'live2d').motions.some((motion) => motion.id === 'vrma:story')).toBe(false);
    const ambiguous = manifestWith([
      asset({ checksum: SHA_A, fileRef: 'a.vrma' }),
      asset({ checksum: SHA_B, fileRef: 'b.vrma' }),
    ]);
    expect(ambiguous.motions.filter((motion) => motion.id.startsWith('vrma:story#'))).toEqual([]);
  });

  it('归一化后的非整数/负时长按未知 0 处理，不拖垮整个清单', () => {
    const base = projectUnifiedMotionCatalog({ motions: [], motionAssets: [asset()], rig: 'vrm1' });
    const entry = base.entries[0]!;
    const catalog = {
      ...base,
      entries: [{ ...entry, durationMs: 1.5, metadataValid: true, issues: [] }],
    };
    const manifest = withCatalogMotions(getPetCapabilityManifest(), { rig: 'vrm1', catalog });
    expect(manifest.motions.find((motion) => motion.id === 'vrma:story'))
      .toMatchObject({ durationMs: 0, source: 'catalog' });
  });

  it('缺少时长保留 0，非 VRMA/缺 fileRef/非 vrma: 稳定 ID 不加入', () => {
    const manifest = manifestWith([
      asset({ id: 'vrma:no-duration', durationMs: undefined }),
      asset({ id: 'vrma:no-file', fileRef: undefined }),
      asset({ id: 'motion:legacy-row' }),
      asset({ id: 'embedded:x', sourceKind: 'embedded' }),
      asset({ id: 'vrma:no-checksum', checksum: undefined }),
      asset({ id: 'vrma:' }),
      asset({ id: 'vrma:decimal-duration', durationMs: 1.5 }),
    ]);
    expect(manifest.motions.find((motion) => motion.id === 'vrma:no-duration')).toMatchObject({
      durationMs: 0,
    });
    expect(manifest.motions.some((motion) => motion.id === 'vrma:no-file')).toBe(false);
    expect(manifest.motions.some((motion) => motion.id === 'motion:legacy-row')).toBe(false);
    expect(manifest.motions.some((motion) => motion.id === 'embedded:x')).toBe(false);
    expect(manifest.motions.some((motion) => motion.id === 'vrma:')).toBe(false);
    expect(manifest.motions.some((motion) => motion.id === 'vrma:decimal-duration')).toBe(false);
  });

  it('动态清单按可用动作重算场戏：vrma:* 场戏在目录到位后出现', () => {
    const base = getPetCapabilityManifest();
    expect(base.scenes.some((scene) => scene.id === 'easter.self-tremble')).toBe(false);
    const manifest = manifestWith([
      asset({
        id: 'vrma:self.emotion.tremble',
        usage: 'reaction',
        distribution: 'builtin',
        fileRef: 'self.emotion.tremble.vrma',
      }),
    ], 'vrm1');
    expect(manifest.scenes.some((scene) => scene.id === 'easter.self-tremble')).toBe(true);
    expect(manifest.scenes.some((scene) => scene.id === 'easter.self-ok')).toBe(false);
  });
});
