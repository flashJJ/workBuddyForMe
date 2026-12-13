import { describe, expect, it } from 'vitest';
import {
  actionAssetDescriptorSchema,
  canBundleActionAsset,
  canUseActionAsset,
  type ActionAssetDescriptor,
} from './action-assets';

const checksum = 'a'.repeat(64);

function asset(patch: Record<string, unknown> = {}): ActionAssetDescriptor {
  return actionAssetDescriptorSchema.parse({
    id: 'vrma:wave-01',
    legacyIds: ['motion.wave'],
    sourceKind: 'vrma',
    usage: 'gesture',
    distribution: 'local-trial',
    sourceUrl: 'https://example.test/wave',
    license: { id: 'CC0-1.0', redistribution: 'yes', evidenceRef: 'ledger#wave' },
    checksum,
    durationMs: 1200,
    rigCompatibility: { vrm0: 'load-passed', vrm1: 'dynamic-passed' },
    loopQuality: 'not-applicable',
    access: ['story', 'preview'],
    reviewStatus: 'dynamic-passed',
    ...patch,
  });
}

describe('ActionAssetDescriptor', () => {
  it('保留 legacyIds，非法 sha256/未知枚举被拒绝', () => {
    expect(asset().legacyIds).toEqual(['motion.wave']);
    expect(() => asset({ checksum: 'xyz' })).toThrow();
    expect(() => asset({ sourceKind: 'unknown' as never })).toThrow();
  });

  it('builtin 必须明确允许再分发；local-trial unknown 可以登记但不能打包', () => {
    expect(() => asset({ distribution: 'builtin' })).not.toThrow();
    expect(() => asset({
      distribution: 'builtin',
      license: { id: 'Shapeweld', commercial: 'unknown', modification: 'unknown', redistribution: 'unknown' },
    })).toThrow(/再分发/);
    const trial = asset({
      distribution: 'local-trial',
      license: { id: 'unknown', commercial: 'unknown', modification: 'unknown', redistribution: 'unknown' },
    });
    expect(canBundleActionAsset(trial)).toBe(false);
  });
});

describe('canUseActionAsset / canBundleActionAsset', () => {
  const context = { rig: 'vrm1', usage: 'gesture', access: 'story' } as const;

  it('拒绝/未完成评审/未知或不兼容 rig/用途/访问位均不可用', () => {
    expect(canUseActionAsset(asset({ reviewStatus: 'rejected' }), context)).toMatchObject({ ok: false, reason: 'rejected' });
    expect(canUseActionAsset(asset({ reviewStatus: 'acquired' }), context)).toMatchObject({ reason: 'review-incomplete' });
    expect(canUseActionAsset(asset({ rigCompatibility: { vrm0: 'unknown', vrm1: 'unknown', live2d: 'unknown' } }), context)).toMatchObject({ reason: 'rig-unknown' });
    expect(canUseActionAsset(asset({ rigCompatibility: { vrm0: 'unknown', vrm1: 'incompatible', live2d: 'unknown' } }), context)).toMatchObject({ reason: 'rig-incompatible' });
    expect(canUseActionAsset(asset({ usage: 'idle' }), context)).toMatchObject({ reason: 'usage' });
    expect(canUseActionAsset(asset({ access: ['preview'] }), context)).toMatchObject({ reason: 'access' });
    expect(canUseActionAsset(asset(), context)).toEqual({ ok: true });
  });

  it('打包需要 approved + 再分发 + 指纹 + 来源证据；动态通过不等于 approved', () => {
    expect(canBundleActionAsset(asset())).toBe(false);
    const approved = asset({ reviewStatus: 'approved', distribution: 'builtin' });
    expect(canBundleActionAsset(approved)).toBe(true);
    expect(canBundleActionAsset(approved)).not.toBe('法务批准');
    expect(canBundleActionAsset(asset({
      reviewStatus: 'approved', checksum: undefined,
    }))).toBe(false);
    expect(canBundleActionAsset(asset({
      reviewStatus: 'approved', sourceUrl: undefined,
      license: { id: 'CC0', commercial: 'yes', modification: 'yes', redistribution: 'yes' },
    }))).toBe(false);
  });
});
