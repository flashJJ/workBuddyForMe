import { describe, expect, it } from 'vitest';
import type { MotionAsset } from '@wbfm/shared/schemas';
import { projectUnifiedMotionCatalog } from '@/features/avatar/motion/catalog';
import {
  idlePoolReasonLabel, idlePoolStatus, summarizeIdlePool,
} from './idle-pool';
import { findCatalogEntry, playabilityLabel } from '../motion-review/playability';

function motion(id: string, name: string): MotionAsset {
  return {
    id, name, fileRef: `${id}.vrma`, canonicalId: `vrma:${id}`, byteLength: 1024,
    segment: 'single', mood: 'normal', createdAt: '2026-01-01T00:00:00.000Z',
  };
}

function catalog(rig: 'vrm0' | 'vrm1') {
  return projectUnifiedMotionCatalog({
    motions: [],
    rig,
    motionAssets: [{
      id: 'idle-1', name: '待机 A', fileRef: 'idle-1.vrma', canonicalId: 'vrma:idle-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      performance: {
        sourceKind: 'vrma', usage: 'idle', distribution: 'user-import',
        reviewStatus: 'approved', access: ['preview', 'story', 'idlePool'], loopQuality: 'seamless',
        rigCompatibility: { vrm0: rig === 'vrm0' ? 'dynamic-passed' : 'unknown',
          vrm1: rig === 'vrm1' ? 'dynamic-passed' : 'unknown', live2d: 'unknown' },
        license: { id: 'CC0-1.0', commercial: 'yes', modification: 'yes', redistribution: 'yes' },
      },
    }, {
      id: 'story-1', name: '剧情 B', fileRef: 'story-1.vrma', canonicalId: 'vrma:story-1',
      createdAt: '2026-01-01T00:00:00.000Z',
      performance: {
        sourceKind: 'vrma', usage: 'story', distribution: 'user-import',
        reviewStatus: 'dynamic-passed', access: ['preview', 'story'], loopQuality: 'not-applicable',
        rigCompatibility: { vrm0: 'dynamic-passed', vrm1: 'dynamic-passed', live2d: 'unknown' },
        license: { id: 'CC0-1.0', commercial: 'yes', modification: 'yes', redistribution: 'yes' },
      },
    }],
  });
}

describe('idlePool 管理投影', () => {
  it('只把通过 idlePool 门的动作列入对应 rig 待机池，并给出不可用原因标签', () => {
    const motions = [motion('idle-1', '待机 A'), motion('story-1', '剧情 B')];
    const summaries = summarizeIdlePool({ vrm1: catalog('vrm1') }, motions);
    expect(summaries.find((item) => item.rig === 'vrm1')).toMatchObject({
      loaded: true,
      eligible: [{ motion: { id: 'idle-1' } }],
    });
    expect(summaries.find((item) => item.rig === 'vrm0')).toMatchObject({ loaded: false, eligible: [] });
    expect(idlePoolStatus(catalog('vrm1'), motions[1]!)).toMatchObject({
      ok: false, reason: 'usage', label: '用途不是 idle',
    });
    expect(idlePoolStatus(undefined, motions[0]!).label).toBe('目录未就绪');
    expect(idlePoolReasonLabel('loop-quality')).toBe('循环质量未合格');
    expect(idlePoolReasonLabel('custom-reason')).toBe('custom-reason');
    const vrm1 = catalog('vrm1');
    expect(playabilityLabel(findCatalogEntry(vrm1, motions[0]!), 'vrm1'))
      .toContain('idlePool 可进入待机池');
    expect(playabilityLabel(findCatalogEntry(vrm1, motions[1]!), 'vrm1'))
      .toContain('idlePool 用途不是 idle');
  });
});
