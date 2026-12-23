import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectUnifiedMotionCatalog } from '../catalog';
import { directiveMotionUrl } from '../directive/directive-motion';
import {
  BUILTIN_ORIGINAL_RECORDS,
  BUILTIN_MOTION_RECORDS,
  bundledMotionPublicUrl,
  isBundledMotionFileRef,
} from '../builtin-booth';

describe('v7.71 后续：自创原创内置 VRMA 清单', () => {
  it('3 条原创动作与 BOOTH 29 条合并为 32 条内置清单，许可/门禁元数据完整', () => {
    expect(BUILTIN_ORIGINAL_RECORDS).toHaveLength(3);
    expect(BUILTIN_MOTION_RECORDS).toHaveLength(32);
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [...BUILTIN_MOTION_RECORDS],
      rig: 'vrm1',
    });
    expect(catalog.entries).toHaveLength(32);
    expect(catalog.stats.byDistribution.builtin).toBe(32);
    const originals = catalog.entries.filter((entry) => entry.id.startsWith('vrma:original-'));
    expect(originals).toHaveLength(3);
    for (const entry of originals) {
      expect(entry).toMatchObject({
        sourceKind: 'vrma',
        distribution: 'builtin',
        reviewStatus: 'approved',
        loopQuality: 'not-applicable',
        metadataValid: true,
        issues: [],
      });
      expect(entry.fileRef).toMatch(/^original\/wbfm-.+\.vrma$/);
      expect(entry.license).toMatchObject({
        id: 'CC0-1.0', commercial: 'yes', modification: 'yes', redistribution: 'yes',
      });
      expect(entry.bundle).toEqual({ ok: true, reason: 'allowed' });
      expect(entry.playability.preview.ok).toBe(true);
      expect(entry.playability.story.ok).toBe(true);
      expect(entry.access).not.toContain('idlePool');
    }
  });

  it('静态文件与清单 checksum/byteLength 一致，走 public 直出 URL', () => {
    for (const record of BUILTIN_ORIGINAL_RECORDS) {
      const buffer = readFileSync(join(process.cwd(), 'public', 'motions', record.fileRef));
      expect(buffer.byteLength).toBe(record.byteLength);
      expect(createHash('sha256').update(buffer).digest('hex')).toBe(record.checksum);
      expect(isBundledMotionFileRef(record.fileRef)).toBe(true);
      expect(bundledMotionPublicUrl(record.fileRef)).toBe(`/motions/${record.fileRef}`);
      expect(directiveMotionUrl(record.fileRef)).toBe(`/motions/${record.fileRef}`);
    }
  });
});
