import { describe, expect, it } from 'vitest';
import {
  ACTION_ACCESS,
  ACTION_USAGES,
  CAPABILITY_VALUES,
  LICENSE_VALUES,
  LOOP_QUALITIES,
  REVIEW_STATUSES,
} from './action-assets';
import {
  motionPerformancePatchSchema,
  motionReviewUpdateSchema,
} from './motion-review-patch';

describe('motionReviewUpdateSchema', () => {
  it('保留 shared 允许的用途、访问位、循环质量与非 approved 评审状态', () => {
    for (const usage of ACTION_USAGES) {
      expect(motionPerformancePatchSchema.safeParse({ usage }).success).toBe(true);
    }
    for (const access of ACTION_ACCESS) {
      expect(motionPerformancePatchSchema.safeParse({ access: [access] }).success).toBe(true);
    }
    for (const loopQuality of LOOP_QUALITIES) {
      expect(motionPerformancePatchSchema.safeParse({ loopQuality }).success).toBe(true);
    }
    for (const reviewStatus of REVIEW_STATUSES.filter((value) => value !== 'approved')) {
      expect(motionPerformancePatchSchema.safeParse({ reviewStatus }).success).toBe(true);
    }
    expect(motionPerformancePatchSchema.safeParse({ reviewStatus: 'approved' }).success).toBe(false);
    expect(motionPerformancePatchSchema.safeParse({ distribution: 'user-import' }).success).toBe(true);
    expect(motionPerformancePatchSchema.safeParse({ distribution: 'local-trial' }).success).toBe(true);
    expect(motionPerformancePatchSchema.safeParse({ distribution: 'builtin' }).success).toBe(false);
    expect(motionPerformancePatchSchema.safeParse({ distribution: 'capability-pack' }).success).toBe(false);
  });

  it('license 三态/evidenceRef 与 rig 三键状态可局部提交，partial 不注入缺省值', () => {
    for (const value of LICENSE_VALUES) {
      expect(motionPerformancePatchSchema.safeParse({
        license: { commercial: value, modification: value, redistribution: value },
      }).success).toBe(true);
    }
    for (const value of CAPABILITY_VALUES) {
      expect(motionPerformancePatchSchema.safeParse({
        rigCompatibility: { vrm0: value, vrm1: value, live2d: value },
      }).success).toBe(true);
    }
    const license = motionPerformancePatchSchema.parse({ license: { evidenceRef: 'ledger#1' } });
    expect(license.license).toEqual({ evidenceRef: 'ledger#1' });
    const rig = motionPerformancePatchSchema.parse({ rigCompatibility: { vrm1: 'load-passed' } });
    expect(rig.rigCompatibility).toEqual({ vrm1: 'load-passed' });
  });

  it('来源 URL 仅 http/https，时长安全整数且不超过 30s', () => {
    expect(motionPerformancePatchSchema.safeParse({ sourceUrl: 'https://example.test/a' }).success).toBe(true);
    for (const sourceUrl of ['javascript:alert(1)', 'data:text/plain,x', 'file:///C:/secret']) {
      expect(motionPerformancePatchSchema.safeParse({ sourceUrl }).success).toBe(false);
    }
    expect(motionPerformancePatchSchema.safeParse({ durationMs: 30_000 }).success).toBe(true);
    expect(motionPerformancePatchSchema.safeParse({ durationMs: 30_001 }).success).toBe(false);
    expect(motionPerformancePatchSchema.safeParse({ durationMs: Number.MAX_SAFE_INTEGER + 1 }).success).toBe(false);
  });

  it('expectedUpdatedAt 只作锁字段；空 patch、未知键和身份字段均拒绝', () => {
    expect(motionReviewUpdateSchema.safeParse({ expectedUpdatedAt: '2026-01-01' }).success).toBe(false);
    expect(motionReviewUpdateSchema.safeParse({ author: 'a', expectedUpdatedAt: '2026-01-01' }).success).toBe(true);
    for (const body of [
      { id: 'x' }, { canonicalId: 'vrma:x' }, { checksum: 'a'.repeat(64) },
      { sourceKind: 'vrma' }, { note: 'x' }, { expectedUpdatedAt: 123 },
      { author: 'a', expectedUpdatedAt: 'x', unknown: true },
    ]) {
      expect(motionReviewUpdateSchema.safeParse(body).success).toBe(false);
    }
  });
});
