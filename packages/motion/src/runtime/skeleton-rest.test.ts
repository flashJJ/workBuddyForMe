import { describe, expect, it } from 'vitest';
import type { BoneQuat } from '../contracts';
import { captureRestOnce, maxRestDrift, quaternionAngle, type RestBoneReader } from './skeleton-rest';

function setup() {
  const values = new Map<string, BoneQuat>([
    ['hand', { x: 0, y: 0, z: 0, w: 1 }],
    ['thumb', { x: 0, y: 0, z: 0, w: 1 }],
  ]);
  const reader: RestBoneReader = {
    read(name, out) {
      const value = values.get(name);
      if (!value) return false;
      Object.assign(out, value);
      return true;
    },
  };
  return { values, reader };
}

describe('skeleton REST 生命周期', () => {
  it('首次 capture 初始化；姿态变化后的普通 capture 不覆盖 REST', () => {
    const { values, reader } = setup();
    const rest = new Map<string, BoneQuat>();
    expect(captureRestOnce(rest, reader, ['hand', 'thumb'])).toBe(true);

    values.get('hand')!.z = 0.5;
    expect(captureRestOnce(rest, reader, ['hand', 'thumb'])).toBe(false);
    expect(rest.get('hand')!.z).toBe(0);
    expect(maxRestDrift(rest, reader)).toBeGreaterThan(0.9);
  });

  it('部分骨骼首次捕获后，其余骨骼仍可补初始化，已捕获骨骼不被覆盖', () => {
    const { values, reader } = setup();
    const rest = new Map<string, BoneQuat>();
    expect(captureRestOnce(rest, reader, ['hand'])).toBe(true);

    values.get('hand')!.z = 1;
    expect(captureRestOnce(rest, reader, ['hand', 'thumb'])).toBe(true);
    expect(rest.get('hand')!.z).toBe(0);
    expect(rest.has('thumb')).toBe(true);
    expect(captureRestOnce(rest, reader, ['hand', 'thumb'])).toBe(false);
  });

  it('显式 rebuild 才允许重建；未知骨骼跳过', () => {
    const { values, reader } = setup();
    const rest = new Map<string, BoneQuat>();
    captureRestOnce(rest, reader, ['hand']);
    values.get('hand')!.z = 0.5;
    values.get('thumb')!.z = 0.2;

    expect(captureRestOnce(rest, reader, ['hand', 'missing'], { rebuild: true })).toBe(true);
    expect(rest.get('hand')!.z).toBe(0.5);
    expect(rest.has('missing')).toBe(false);
  });

  it('四元数角差走最短路径，不受符号影响', () => {
    const identity: BoneQuat = { x: 0, y: 0, z: 0, w: 1 };
    const negative = { ...identity, w: -1 };
    const rotated: BoneQuat = { x: 0, y: 0, z: Math.sin(0.3), w: Math.cos(0.3) };
    expect(quaternionAngle(identity, negative)).toBeCloseTo(0, 6);
    expect(quaternionAngle(identity, rotated)).toBeCloseTo(0.6, 6);
  });
});
