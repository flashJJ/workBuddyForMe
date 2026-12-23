import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectUnifiedMotionCatalog } from '../catalog';
import { directiveMotionUrl } from '../directive/directive-motion';
import { isBundledMotionFileRef } from '../builtin-booth';
import { BUILTIN_BOOTH_ROUND3_RECORDS } from '../builtin-booth-round3';

describe('v7.28：缺口表 BOOTH CC0 候选 round3 内置清单', () => {
  it('7 条候选均为 builtin/CC0/approved，可 preview/story，不进 idlePool', () => {
    expect(BUILTIN_BOOTH_ROUND3_RECORDS).toHaveLength(7);
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [...BUILTIN_BOOTH_ROUND3_RECORDS],
      rig: 'vrm1',
    });
    expect(catalog.entries).toHaveLength(7);
    expect(catalog.stats.byDistribution.builtin).toBe(7);
    for (const entry of catalog.entries) {
      expect(entry).toMatchObject({
        sourceKind: 'vrma',
        distribution: 'builtin',
        reviewStatus: 'approved',
        loopQuality: 'not-applicable',
        metadataValid: true,
        issues: [],
      });
      expect(entry.id).toMatch(/^vrma:booth-r3-/);
      expect(entry.fileRef).toMatch(/^booth\/r3_.+\.vrma$/);
      expect(entry.license).toMatchObject({
        id: 'CC0-1.0', commercial: 'yes', modification: 'yes', redistribution: 'yes',
      });
      expect(entry.bundle).toEqual({ ok: true, reason: 'allowed' });
      expect(entry.playability.preview.ok).toBe(true);
      expect(entry.playability.story.ok).toBe(true);
      expect(entry.access).not.toContain('idlePool');
    }
  });

  it('静态文件与清单 checksum/byteLength 一致，URL 直出 public 动作', () => {
    expect(new Set(BUILTIN_BOOTH_ROUND3_RECORDS.map((record) => record.canonicalId)).size).toBe(7);
    expect(new Set(BUILTIN_BOOTH_ROUND3_RECORDS.map((record) => record.fileRef)).size).toBe(7);
    for (const record of BUILTIN_BOOTH_ROUND3_RECORDS) {
      const file = join(process.cwd(), 'public', 'motions', record.fileRef);
      const buffer = readFileSync(file);
      expect(buffer.byteLength).toBe(record.byteLength);
      expect(createHash('sha256').update(buffer).digest('hex')).toBe(record.checksum);
      expect(isBundledMotionFileRef(record.fileRef)).toBe(true);
      expect(directiveMotionUrl(record.fileRef)).toBe(`/motions/${record.fileRef}`);
    }
  });
});
