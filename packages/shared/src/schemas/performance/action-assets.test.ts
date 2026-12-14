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

  it('接受旧 motion:<fileRef> 最长 127 字符，128 仍拒绝', () => {
    const legacy = `motion:${'f'.repeat(120)}`;
    expect(asset({ id: legacy }).id).toBe(legacy);
    expect(() => asset({ id: `motion:${'f'.repeat(121)}` })).toThrow();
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

  it('preview/story/idlePool 分级：load-passed 不能进 story，循环未知不能进 idlePool', () => {
    const loaded = asset({
      usage: 'idle', reviewStatus: 'load-passed', access: ['preview', 'story', 'idlePool'],
      rigCompatibility: { vrm0: 'unknown', vrm1: 'load-passed', live2d: 'unknown' },
    });
    expect(canUseActionAsset(loaded, { rig: 'vrm1', usage: 'idle', access: 'preview' }).ok).toBe(true);
    expect(canUseActionAsset(loaded, { rig: 'vrm1', usage: 'idle', access: 'story' }))
      .toMatchObject({ ok: false, reason: 'review-required' });
    expect(canUseActionAsset(loaded, { rig: 'vrm1', usage: 'idle', access: 'idlePool' }))
      .toMatchObject({ ok: false, reason: 'review-required' });

    const dynamic = asset({
      usage: 'idle', reviewStatus: 'dynamic-passed', loopQuality: 'unknown', access: ['idlePool'],
    });
    expect(canUseActionAsset(dynamic, { rig: 'vrm1', usage: 'idle', access: 'idlePool' }))
      .toMatchObject({ reason: 'review-required' });
    const approvedLoadedRig = asset({
      usage: 'idle', reviewStatus: 'approved', loopQuality: 'seamless', access: ['story', 'idlePool'],
      rigCompatibility: { vrm0: 'unknown', vrm1: 'load-passed', live2d: 'unknown' },
    });
    expect(canUseActionAsset(approvedLoadedRig, { rig: 'vrm1', usage: 'idle', access: 'story' }))
      .toMatchObject({ reason: 'review-required' });
    expect(canUseActionAsset(approvedLoadedRig, { rig: 'vrm1', usage: 'idle', access: 'idlePool' }))
      .toMatchObject({ reason: 'review-required' });
    const approvedUnknownLoop = asset({
      usage: 'idle', reviewStatus: 'approved', loopQuality: 'unknown', access: ['idlePool'],
    });
    expect(canUseActionAsset(approvedUnknownLoop, { rig: 'vrm1', usage: 'idle', access: 'idlePool' }))
      .toMatchObject({ reason: 'loop-quality' });
    const approvedLoop = asset({
      usage: 'idle', reviewStatus: 'approved', loopQuality: 'seamless', access: ['idlePool'],
    });
    expect(canUseActionAsset(approvedLoop, { rig: 'vrm1', usage: 'idle', access: 'idlePool' }))
      .toEqual({ ok: true });
    expect(canUseActionAsset(approvedLoop, { rig: 'vrm1', usage: 'gesture', access: 'idlePool' }))
      .toMatchObject({ ok: false, reason: 'usage' });
  });

  it('未知 rig、原型键、伪造 rig 状态或评审状态即使绕过 TS 也 fail closed', () => {
    for (const rig of ['vrm9', '__proto__', 'constructor']) {
      expect(canUseActionAsset(asset(), {
        rig: rig as never, usage: 'gesture', access: 'preview',
      })).toMatchObject({ ok: false, reason: 'rig-unknown' });
    }
    const hackedRig = {
      ...asset(),
      rigCompatibility: { vrm0: 'unknown', vrm1: 'hacked', live2d: 'unknown' },
    } as unknown as ActionAssetDescriptor;
    expect(canUseActionAsset(hackedRig, context)).toMatchObject({
      ok: false, reason: 'rig-unknown',
    });
    const hackedReview = {
      ...asset(), reviewStatus: 'approved-ish',
    } as unknown as ActionAssetDescriptor;
    expect(canUseActionAsset(hackedReview, context))
      .toMatchObject({ ok: false, reason: 'review-incomplete' });
  });

  it('打包需要 builtin/pack + approved + 再分发 + 指纹 + 来源证据', () => {
    expect(canBundleActionAsset(asset())).toBe(false);
    const approved = asset({ reviewStatus: 'approved', distribution: 'builtin' });
    expect(canBundleActionAsset(approved)).toBe(true);
    expect(canBundleActionAsset(asset({ reviewStatus: 'approved', distribution: 'user-import' }))).toBe(false);
    expect(canBundleActionAsset(asset({ reviewStatus: 'approved', distribution: 'local-trial' }))).toBe(false);
    expect(canBundleActionAsset(asset({
      reviewStatus: 'approved', checksum: undefined,
    }))).toBe(false);
    expect(canBundleActionAsset(asset({
      reviewStatus: 'approved', sourceUrl: undefined,
      license: { id: 'CC0', commercial: 'yes', modification: 'yes', redistribution: 'yes' },
    }))).toBe(false);
  });
});
