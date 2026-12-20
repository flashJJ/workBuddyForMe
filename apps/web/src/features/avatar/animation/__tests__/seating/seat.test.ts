import { describe, expect, it } from 'vitest';
import {
  DEFAULT_DROP_RATIO,
  computeSeatPlacement,
  computeSeatProp,
  SEAT_FOOT_CLEARANCE_RATIO,
  type SeatRig,
} from '../../seating';

const RIG: SeatRig = {
  hipLocalY: 0.7, ankleLocalY: 0.06, legLengthM: 0.65,
  thighLengthM: 0.32, shinLengthM: 0.33, forwardZ: 1,
};
const HIPS = { x: 0, y: 0.7, z: 0 };
const ANKLES = {
  left: { x: -0.08, y: 0.32, z: 0.18 },
  right: { x: 0.08, y: 0.32, z: 0.18 },
};

function distance(a: { x: number; y: number; z: number }, b: { x: number; y: number; z: number }) {
  return Math.hypot(a.x - b.x, a.y - b.y, a.z - b.z);
}

describe('computeSeatPlacement（坐姿高度锚点）', () => {
  it('坐桌沿：按比例下沉，脚踝回到站立高度，保留坐姿的 x/z', () => {
    const p = computeSeatPlacement({ mode: 'desk' }, RIG, HIPS, ANKLES);
    expect(p.rootDropM).toBeCloseTo(0.7 * DEFAULT_DROP_RATIO.desk, 5);
    expect(p.feet.left.y).toBeCloseTo(RIG.ankleLocalY, 5);
    expect(p.feet.right.y).toBeCloseTo(RIG.ankleLocalY, 5);
    expect(p.feet.left.x).toBeCloseTo(-0.08, 5);
    expect(p.feet.right.z).toBeCloseTo(0.18, 5);
  });

  it('坐窗沿：大腿水平前伸、小腿垂直向下、双膝并拢；自动下沉后脚落回站立踝高并留窗口底安全余量', () => {
    const p = computeSeatPlacement({ mode: 'sill' }, RIG, HIPS, ANKLES);
    // 自动下沉：髋高 - (踝高 + 小腿长) - 12% 髋高脚底留白（避免前伸透视把鞋尖推到窗口底外）
    expect(p.rootDropM).toBeCloseTo(
      RIG.hipLocalY - (RIG.ankleLocalY + RIG.shinLengthM!) - RIG.hipLocalY * SEAT_FOOT_CLEARANCE_RATIO, 5,
    );
    // 局部目标：踝在髋下方「小腿长」处（膝与髋同高，大腿水平）；root 下沉后世界高回到站立踝高 + 留白
    expect(HIPS.y - p.feet.left.y).toBeCloseTo(RIG.shinLengthM!, 5);
    expect(HIPS.y - p.feet.right.y).toBeCloseTo(RIG.shinLengthM!, 5);
    expect(p.feet.left.y - p.rootDropM).toBeCloseTo(RIG.ankleLocalY + RIG.hipLocalY * SEAT_FOOT_CLEARANCE_RATIO, 5);
    // 大腿水平前伸：前后差 = 大腿长（forwardZ=+1）
    expect(p.feet.left.z - HIPS.z).toBeCloseTo(RIG.thighLengthM!, 5);
    expect(p.feet.right.z - HIPS.z).toBeCloseTo(RIG.thighLengthM!, 5);
    // 双膝并拢：左右脚比站立更靠近中线，且不越过髋侧上限
    expect(Math.abs(p.feet.left.x)).toBeLessThanOrEqual(RIG.hipLocalY * 0.055 + 1e-9);
    expect(p.feet.right.x).toBeCloseTo(-p.feet.left.x, 8);
    expect(Math.abs(p.feet.left.x)).toBeLessThan(Math.abs(ANKLES.left.x));
    // 脚端目标不超过冻结腿长安全比例
    expect(distance(p.feet.left, HIPS)).toBeLessThanOrEqual(RIG.legLengthM * 0.98 + 1e-6);
    expect(distance(p.feet.right, HIPS)).toBeLessThanOrEqual(RIG.legLengthM * 0.98 + 1e-6);
  });

  it('坐窗沿：显式 dropRatio 只改变整体下沉，不破坏大腿水平/小腿垂直几何', () => {
    const p = computeSeatPlacement({ mode: 'sill', dropRatio: 0.18 }, RIG, HIPS, ANKLES);
    expect(p.rootDropM).toBeCloseTo(RIG.hipLocalY * 0.18, 5);
    expect(HIPS.y - p.feet.left.y).toBeCloseTo(RIG.shinLengthM!, 5);
    expect(p.feet.left.z - HIPS.z).toBeCloseTo(RIG.thighLengthM!, 5);
    // VRM0 前向 -1 时朝模型局部 -Z 伸出
    const vrm0 = computeSeatPlacement({ mode: 'sill' }, { ...RIG, forwardZ: -1 }, HIPS, ANKLES);
    expect(vrm0.feet.left.z - HIPS.z).toBeCloseTo(-RIG.thighLengthM!, 5);
  });

  it('目标过远时只收水平距离，脚仍保持地面高度', () => {
    const far = { left: { x: -0.08, y: 0.3, z: 2 }, right: { x: 0.08, y: 0.3, z: 2 } };
    const p = computeSeatPlacement({ mode: 'desk' }, RIG, HIPS, far);
    const hip = { x: HIPS.x, y: HIPS.y - p.rootDropM, z: HIPS.z };
    expect(p.feet.left.y).toBeCloseTo(RIG.ankleLocalY, 5);
    expect(p.feet.left.z).toBeLessThan(far.left.z);
    expect(distance(p.feet.left, hip)).toBeCloseTo(RIG.legLengthM * 0.98, 5);
  });

  it('dropRatio 可覆盖并钳在 0..0.8', () => {
    expect(computeSeatPlacement({ mode: 'desk', dropRatio: 0 }, RIG, HIPS, ANKLES).rootDropM).toBe(0);
    expect(computeSeatPlacement({ mode: 'sill', dropRatio: 0.9 }, RIG, HIPS, ANKLES).rootDropM).toBeCloseTo(
      0.7 * 0.8,
      5,
    );
  });
});

describe('computeSeatProp（坐面尺寸）', () => {
  it('按站立髋高缩放，坐面固定在臀部下方', () => {
    const spec = computeSeatProp('sill', RIG);
    expect(spec.width).toBeCloseTo(0.7 * 0.92, 5);
    expect(spec.depth).toBeCloseTo(0.7 * 0.46, 5);
    expect(spec.thickness).toBeCloseTo(0.7 * 0.07, 5);
    expect(spec.contactDropM).toBeCloseTo(0.7 * 0.13, 5);
    expect(spec.frontGapM).toBeCloseTo(0.7 * 0.02, 5);
  });

  it('坐窗沿更宽更薄，坐桌沿更窄更厚', () => {
    const sill = computeSeatProp('sill', RIG);
    const desk = computeSeatProp('desk', RIG);
    expect(sill.width).toBeGreaterThan(desk.width);
    expect(sill.thickness).toBeLessThan(desk.thickness);
    expect(sill.color).not.toBe(desk.color);
  });
});
