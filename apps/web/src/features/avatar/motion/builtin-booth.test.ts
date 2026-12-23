import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectUnifiedMotionCatalog } from './catalog';
import { directiveMotionUrl } from './directive/directive-motion';
import {
  BUILTIN_BOOTH_RECORDS,
  bundledMotionPublicUrl,
  isBundledMotionFileRef,
} from './builtin-booth';
import { BUILTIN_BOOTH_ROUND2_RECORDS } from './builtin-booth-round2';

describe('v7.71 U3-4/U3-4b + v7.28 round3：BOOTH CC0 内置 VRMA 清单', () => {
  it('36 项（BOOTH 8 + CC0 精选 21 + 候选 7）均为 builtin/CC0/approved，可打包、可 story/preview，不进 idlePool', () => {
    expect(BUILTIN_BOOTH_RECORDS).toHaveLength(36);
    expect(BUILTIN_BOOTH_ROUND2_RECORDS).toHaveLength(21);
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [...BUILTIN_BOOTH_RECORDS],
      rig: 'vrm1',
    });
    expect(catalog.entries).toHaveLength(36);
    expect(catalog.stats.byDistribution.builtin).toBe(36);
    for (const entry of catalog.entries) {
      expect(entry).toMatchObject({
        sourceKind: 'vrma',
        distribution: 'builtin',
        reviewStatus: 'approved',
        loopQuality: 'not-applicable',
        metadataValid: true,
        issues: [],
      });
      expect(entry.id).toMatch(/^vrma:booth-/);
      expect(entry.fileRef).toMatch(/^booth\/.+\.vrma$/);
      expect(entry.license).toMatchObject({
        id: 'CC0-1.0', commercial: 'yes', modification: 'yes', redistribution: 'yes',
      });
      expect(entry.bundle).toEqual({ ok: true, reason: 'allowed' });
      expect(entry.playability.preview.ok).toBe(true);
      expect(entry.playability.story.ok).toBe(true);
      expect(entry.access).not.toContain('idlePool');
      expect(entry.legacyIds).toEqual([`motion:${entry.fileRef}`]);
    }
    const vrm0 = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [...BUILTIN_BOOTH_RECORDS],
      rig: 'vrm0',
    });
    expect(vrm0.entries.every((entry) => entry.playability.story.ok)).toBe(true);
    const live2d = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [...BUILTIN_BOOTH_RECORDS],
      rig: 'live2d',
    });
    expect(live2d.entries.every((entry) => !entry.playability.preview.ok)).toBe(true);
  });

  it('静态文件与清单 checksum/ byteLength 一致，且 URL 直出 public 动作', () => {
    expect(new Set(BUILTIN_BOOTH_RECORDS.map((record) => record.canonicalId)).size).toBe(36);
    expect(new Set(BUILTIN_BOOTH_RECORDS.map((record) => record.fileRef)).size).toBe(36);
    for (const record of BUILTIN_BOOTH_RECORDS) {
      const file = join(process.cwd(), 'public', 'motions', record.fileRef);
      const buffer = readFileSync(file);
      expect(buffer.byteLength).toBe(record.byteLength);
      expect(createHash('sha256').update(buffer).digest('hex')).toBe(record.checksum);
      expect(isBundledMotionFileRef(record.fileRef)).toBe(true);
      expect(bundledMotionPublicUrl(record.fileRef)).toBe(`/motions/${record.fileRef}`);
      expect(directiveMotionUrl(record.fileRef)).toBe(`/motions/${record.fileRef}`);
    }
    expect(directiveMotionUrl('wave.vrma')).toBe('/api/motions/wave.vrma/file');
  });
});
