import { describe, expect, it } from 'vitest';
import type { MotionAsset } from '@wbfm/shared/schemas';
import { canSubmitReview, motionReviewPatch, reviewDraftFromMotion } from './model';

function motion(performance?: Record<string, unknown>): MotionAsset {
  return {
    id: 'row-1', name: 'test', fileRef: 'motion-1.vrma', byteLength: 10,
    segment: 'single', mood: 'normal',
    createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-02T00:00:00.000Z',
    ...(performance ? { performance } : {}),
  };
}

describe('motion review model', () => {
  it('旧记录缺字段时保守显示 unknown/acquired/空 access', () => {
    const draft = reviewDraftFromMotion(motion());
    expect(draft).toMatchObject({
      usage: 'unknown', reviewStatus: 'acquired', access: [], vrm1: 'unknown',
      commercial: 'unknown', redistribution: 'unknown',
    });
  });

  it('未修改时只携带乐观锁，不把旧 unknown/access 写成新值', () => {
    const asset = motion();
    expect(motionReviewPatch(asset, reviewDraftFromMotion(asset))).toEqual({
      expectedUpdatedAt: asset.updatedAt,
    });
  });

  it('无改动不可提交；旧记录空 access 不阻塞其他字段，但清空新 access 会阻止', () => {
    const asset = motion();
    const draft = reviewDraftFromMotion(asset);
    expect(canSubmitReview(asset, draft)).toBe(false);
    expect(canSubmitReview(asset, { ...draft, reviewStatus: 'load-passed' })).toBe(true);
    const withAccess = motion({ access: ['preview'] });
    expect(canSubmitReview(withAccess, {
      ...reviewDraftFromMotion(withAccess), access: [],
    })).toBe(false);
    expect(canSubmitReview(asset, { ...draft, licenseId: '' })).toBe(false);
  });

  it('损坏的 rig 枚举禁止增量保存，避免只改其他键仍被整单拒绝', () => {
    const asset = motion({ rigCompatibility: { vrm1: 'mostly-ok' } });
    const draft = reviewDraftFromMotion(asset);
    expect(canSubmitReview(asset, { ...draft, vrm0: 'load-passed' })).toBe(false);
  });

  it('只提交变化的 rig 键、许可键与 access，并保留乐观锁', () => {
    const asset = motion({
      usage: 'gesture', reviewStatus: 'dynamic-passed', access: ['preview'],
      rigCompatibility: { vrm0: 'unknown', vrm1: 'load-passed' },
      license: { id: 'CC0', commercial: 'yes', modification: 'yes', redistribution: 'yes' },
    });
    const draft = {
      ...reviewDraftFromMotion(asset),
      access: ['preview', 'story'],
      vrm1: 'dynamic-passed',
      commercial: 'unknown',
    };
    expect(motionReviewPatch(asset, draft)).toEqual({
      access: ['preview', 'story'],
      rigCompatibility: { vrm1: 'dynamic-passed' },
      license: { commercial: 'unknown' },
      expectedUpdatedAt: asset.updatedAt,
    });
  });
});
