import { describe, expect, it } from 'vitest';
import { resolveCatalogRig } from './index';

const avatars = [
  { id: 'avatar-1', fileRef: 'vrm-one.vrm', meta: { vrmVersion: '1.0' as const } },
  { id: 'avatar-0', fileRef: 'vrm-zero.vrm', meta: { vrmVersion: '0.x' as const } },
  { id: 'avatar-unknown', fileRef: 'vrm-unknown.vrm', meta: {} },
];

describe('catalog rig 来源', () => {
  it('显式合法 rig 优先，非法值回退 modelId 元数据', () => {
    expect(resolveCatalogRig({
      explicitRig: 'vrm0', modelId: 'vrm:vrm-one.vrm', avatars,
    })).toEqual({ rig: 'vrm0', rigSource: 'explicit' });
    expect(resolveCatalogRig({
      explicitRig: 'bad', modelId: 'vrm:vrm-one.vrm', avatars,
    })).toEqual({ rig: 'vrm1', rigSource: 'vrm-metadata' });
  });

  it('modelId 支持导入 ID/fileRef；版本缺失、未知模型和内置模型均保持 unknown', () => {
    expect(resolveCatalogRig({ explicitRig: null, modelId: 'vrm:avatar-0', avatars }))
      .toEqual({ rig: 'vrm0', rigSource: 'vrm-metadata' });
    expect(resolveCatalogRig({ explicitRig: null, modelId: 'vrm:vrm-one.vrm', avatars }))
      .toEqual({ rig: 'vrm1', rigSource: 'vrm-metadata' });
    for (const modelId of ['vrm:avatar-unknown', 'vrm:not-imported.vrm', 'haru', null]) {
      expect(resolveCatalogRig({ explicitRig: null, modelId, avatars }))
        .toEqual({ rigSource: 'unknown' });
    }
  });

  it('id/fileRef 多命中或 meta 损坏时保守回落 unknown，不取首条/不抛错', () => {
    const ambiguous = [
      { id: 'same-ref', fileRef: 'a.vrm', meta: { vrmVersion: '0.x' as const } },
      { id: 'other', fileRef: 'same-ref', meta: { vrmVersion: '1.0' as const } },
    ];
    expect(resolveCatalogRig({ explicitRig: null, modelId: 'vrm:same-ref', avatars: ambiguous }))
      .toEqual({ rigSource: 'unknown' });
    const broken = [{ id: 'broken', fileRef: 'broken.vrm', meta: null }];
    expect(resolveCatalogRig({ explicitRig: null, modelId: 'vrm:broken', avatars: broken }))
      .toEqual({ rigSource: 'unknown' });
  });
});
