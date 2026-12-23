import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { projectUnifiedMotionCatalog } from '../catalog';
import { resolvePlayableEntry } from '../directive/directive-motion';
import { directiveMotionUrl } from '../directive/directive-motion';
import {
  BUILTIN_MOTION_RECORDS,
  bundledMotionPublicUrl,
  isBundledMotionFileRef,
} from '../builtin-booth';
import { BUILTIN_ORIGINAL_RECORDS } from './original';

describe('v7.27 + v7.31 + v7.32：自创动作内置 VRMA 清单', () => {
  it('10 条自创动作均为 builtin/CC0/approved，可 preview/story，不进 idlePool', () => {
    expect(BUILTIN_ORIGINAL_RECORDS).toHaveLength(10);
    expect(BUILTIN_MOTION_RECORDS).toHaveLength(46);
    expect(BUILTIN_ORIGINAL_RECORDS.map((record) => record.canonicalId)).toEqual([
      'vrma:self.gesture.beckon',
      'vrma:self.gesture.please',
      'vrma:self.gesture.stop-no',
      'vrma:self.emotion.dejected',
      'vrma:self.emotion.tremble',
      'vrma:self.gesture.ok',
      'vrma:self.gesture.count-fingers',
      'vrma:self.emotion.nuzzle',
      'vrma:self.posture.sit-down',
      'vrma:self.posture.stand-up',
    ]);
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [...BUILTIN_ORIGINAL_RECORDS],
      rig: 'vrm1',
    });
    expect(catalog.entries).toHaveLength(10);
    expect(catalog.stats.byDistribution.builtin).toBe(10);
    for (const entry of catalog.entries) {
      expect(entry).toMatchObject({
        sourceKind: 'vrma',
        distribution: 'builtin',
        reviewStatus: 'approved',
        loopQuality: 'not-applicable',
        metadataValid: true,
        issues: [],
      });
      expect(entry.id).toMatch(/^vrma:self\./);
      expect(entry.fileRef).toMatch(/^original\/.+\.vrma$/);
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
      motionAssets: [...BUILTIN_ORIGINAL_RECORDS],
      rig: 'vrm0',
    });
    expect(vrm0.entries.every((entry) => entry.playability.story.ok)).toBe(true);
    const live2d = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [...BUILTIN_ORIGINAL_RECORDS],
      rig: 'live2d',
    });
    expect(live2d.entries.every((entry) => !entry.playability.preview.ok)).toBe(true);
  });

  it('静态文件与清单 checksum/ byteLength 一致，URL 直出 public 动作且可解析', () => {
    expect(new Set(BUILTIN_ORIGINAL_RECORDS.map((record) => record.canonicalId)).size).toBe(10);
    expect(new Set(BUILTIN_ORIGINAL_RECORDS.map((record) => record.fileRef)).size).toBe(10);
    for (const record of BUILTIN_ORIGINAL_RECORDS) {
      const file = join(process.cwd(), 'public', 'motions', record.fileRef);
      const buffer = readFileSync(file);
      expect(buffer.byteLength).toBe(record.byteLength);
      expect(createHash('sha256').update(buffer).digest('hex')).toBe(record.checksum);
      expect(isBundledMotionFileRef(record.fileRef)).toBe(true);
      expect(bundledMotionPublicUrl(record.fileRef)).toBe(`/motions/${record.fileRef}`);
      expect(directiveMotionUrl(record.fileRef)).toBe(`/motions/${record.fileRef}`);
    }
    const catalog = projectUnifiedMotionCatalog({
      motions: [],
      motionAssets: [...BUILTIN_ORIGINAL_RECORDS],
      rig: 'vrm0',
    });
    for (const record of BUILTIN_ORIGINAL_RECORDS) {
      const resolved = resolvePlayableEntry(catalog, record.canonicalId, 'vrm0', 'story');
      expect(resolved.ok).toBe(true);
      if (resolved.ok) expect(resolved.entry.fileRef).toBe(record.fileRef);
    }
    expect(resolvePlayableEntry(catalog, 'vrma:self.gesture.beckon', 'live2d', 'preview').ok).toBe(false);
    for (const canonicalId of [
      'vrma:self.emotion.tremble', 'vrma:self.gesture.ok', 'vrma:self.gesture.count-fingers',
      'vrma:self.emotion.nuzzle', 'vrma:self.posture.sit-down', 'vrma:self.posture.stand-up',
    ]) {
      const resolved = resolvePlayableEntry(catalog, canonicalId, 'vrm1', 'story');
      expect(resolved.ok).toBe(true);
    }
    expect(directiveMotionUrl('wave.vrma')).toBe('/api/motions/wave.vrma/file');
  });
});
