import { describe, expect, it } from 'vitest';
import { computeChairPlacement, validateSeatTarget, type SeatTarget } from './target';

const rig = { hipLocalY: 0.9, ankleLocalY: 0.08, legLengthM: 0.82, forwardZ: 1 as const };
const hips = { x: 0, y: 0.9, z: 0 };
const ankles = {
  left: { x: -0.1, y: 0.08, z: 0.12 },
  right: { x: 0.1, y: 0.08, z: 0.12 },
};
const target: SeatTarget = {
  mode: 'chair', source: 'debug',
  seat: { x: 0, y: 0.45, z: 0 }, floorY: 0,
};

describe('chair seat target', () => {
  it('drops hips near seat height and keeps both feet on the standing ankle height', () => {
    const result = computeChairPlacement(target, rig, hips, ankles);
    expect(result.rootDropM).toBeCloseTo(0.35, 5);
    expect(result.hipY).toBeCloseTo(0.55, 5);
    // 脚踝目标 = 站立踝高 + 下沉补偿（IK 在 root 下沉后求解）
    expect(result.feet.left.y).toBeCloseTo(0.43, 5);
    expect(result.feet.right.y).toBeCloseTo(0.43, 5);
    expect(result.feet.left.x).toBeLessThan(0);
    expect(result.feet.right.x).toBeGreaterThan(0);
    expect(result.reasons).not.toContain('seat-too-high-for-avatar');
  });

  it('adapts drop to a shorter avatar on a lower chair and rejects a high chair', () => {
    const short = { hipLocalY: 0.62, ankleLocalY: 0.06, legLengthM: 0.56 };
    const low = { ...target, seat: { ...target.seat, y: 0.35 } };
    const result = computeChairPlacement(low, short, { ...hips, y: 0.62 }, ankles);
    expect(result.rootDropM).toBeCloseTo(0.17, 5);
    expect(result.hipY).toBeCloseTo(0.45, 5);
    const rejected = computeChairPlacement(target, short, { ...hips, y: 0.62 }, ankles);
    expect(rejected.rootDropM).toBe(0);
    expect(rejected.reasons).toContain('seat-too-high-for-avatar');
  });

  it('rejects implausible seat height and invalid coordinates', () => {
    expect(validateSeatTarget({ ...target, seat: { ...target.seat, y: 1.1 } }, rig)).toBe('seat-height-out-of-range');
    expect(validateSeatTarget({ ...target, seat: { ...target.seat, x: Number.NaN } }, rig)).toBe('seat-xz-invalid');
  });

  it('mirrors left/right spread and forward direction for VRM0 rigs', () => {
    const vrm0 = { ...rig, forwardZ: -1 as const };
    const vrm0Ankles = {
      left: { x: 0.1, y: 0.08, z: 0.12 },
      right: { x: -0.1, y: 0.08, z: 0.12 },
    };
    const result = computeChairPlacement(target, vrm0, hips, vrm0Ankles);
    expect(result.feet.left.x).toBeGreaterThan(hips.x);
    expect(result.feet.right.x).toBeLessThan(hips.x);
    expect(result.feet.left.z).toBeLessThan(hips.z);
    expect(result.feet.right.z).toBeLessThan(hips.z);
    expect(result.feet.left.y).toBeCloseTo(0.43, 5);
  });

  it('clamps horizontal foot reach without lowering the ankle target', () => {
    const result = computeChairPlacement({ ...target, footForward: 2 }, rig, hips, ankles);
    expect(result.reasons).toContain('foot-reach-clamped');
    expect(result.feet.left.y).toBeCloseTo(0.43, 5);
    expect(result.feet.right.y).toBeCloseTo(0.43, 5);
    expect(Math.hypot(result.feet.left.x, result.feet.left.z)).toBeLessThan(0.82);
  });
});
