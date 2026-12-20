import { describe, expect, it } from 'vitest';
import type { PetWindowAnchorStateEvent } from '@wbfm/shared/pet';
import {
  EDGE_LEAN_BASE_RAD, EDGE_LEAN_MASK, EDGE_LEAN_MAX_RAD, EDGE_LEAN_SAFE_REACH_RATIO,
  canSitOnWindowEdge, computeEdgeLeanPlacement, mapWindowAnchorToEdgePose,
} from './window-edge';
import { SEAT_FOOT_CLEARANCE_RATIO, computeSeatPlacement, computeSeatProp, type SeatRig } from './seat';

function attached(overrides: Partial<PetWindowAnchorStateEvent> = {}): PetWindowAnchorStateEvent {
  return {
    status: 'attached', reason: null, edge: 'top',
    contact: { offsetX: 40, offsetY: -480, contactToleranceDip: 8 },
    actualSpeedDip: 0, targetSpeedDip: 0, movementId: 'sit-1-2',
    petWindowGeneration: 2, anchorGeneration: 3, timestamp: 1000,
    ...overrides,
  };
}

describe('v7.11 Task 4：窗口锚点→坐/靠参数纯映射（TR-4.1/TR-4.3）', () => {
  it('attached 顶框→sill SeatAnchor；左右边→朝窗口方向侧靠；保留接触/代际/移动标识', () => {
    expect(mapWindowAnchorToEdgePose(attached())).toEqual({
      kind: 'sit', edge: 'top',
      anchor: { mode: 'sill' },
      contact: { offsetX: 40, offsetY: -480, toleranceDip: 8 },
      anchorGeneration: 3, petWindowGeneration: 2, movementId: 'sit-1-2',
    });
    // 目标窗口左边缘（桌宠在左）→ 朝屏幕右靠；右边缘 → 朝左靠
    expect(mapWindowAnchorToEdgePose(attached({ edge: 'left', contact: { offsetX: -270, offsetY: 0, contactToleranceDip: 8 } })))
      .toMatchObject({ kind: 'lean', edge: 'left', lean: { direction: 'right' }, anchorGeneration: 3 });
    expect(mapWindowAnchorToEdgePose(attached({ edge: 'right', contact: { offsetX: 270, offsetY: 0, contactToleranceDip: 8 } })))
      .toMatchObject({ kind: 'lean', edge: 'right', lean: { direction: 'left' } });
  });

  it('非 attached/paused/transitioning/detached/idle、未知边缘、缺失接触、非法代际或超容差一律忽略', () => {
    const rejects: Array<PetWindowAnchorStateEvent | null | undefined> = [
      null, undefined,
      attached({ status: 'paused', reason: 'paused', edge: null, contact: null }),
      attached({ status: 'transitioning' }),
      attached({ status: 'detached', reason: 'user-takeover', edge: null, contact: null }),
      attached({ status: 'idle', edge: null, contact: null, anchorGeneration: 0 }),
      attached({ edge: 'bottom' as never }),
      attached({ edge: null }),
      attached({ contact: null }),
      attached({ contact: { offsetX: 0, offsetY: 0, contactToleranceDip: 65 } }),
      attached({ contact: { offsetX: Number.NaN, offsetY: 0, contactToleranceDip: 8 } }),
      attached({ contact: { offsetX: 0, offsetY: 0, contactToleranceDip: Number.POSITIVE_INFINITY } }),
      attached({ anchorGeneration: 0 }),
      attached({ anchorGeneration: 1.5 }),
      attached({ petWindowGeneration: -1 }),
      attached({ petWindowGeneration: 1.2 }),
    ];
    for (const state of rejects) expect(mapWindowAnchorToEdgePose(state)).toBeNull();
  });
});

describe('v7.11 Task 4：受控侧靠纯数学（TR-4.1 可达/缺失/缩放/权重）', () => {
  const RIG = { hipLocalY: 0.9, legLengthM: 0.8 };

  it('方向经 modelRightSign 换算局部侧，spine 旋转符号正确；权重线性淡入', () => {
    const full = computeEdgeLeanPlacement({ direction: 'right' }, RIG, 1, 1);
    expect(full).toMatchObject({ weight: 1, localSide: 1, fallback: null, clamped: false });
    expect(full.spineRollRad).toBeLessThan(0);
    expect(full.lateralShiftM).toBeGreaterThan(0);
    expect(full.reachRatio).toBeGreaterThan(0);
    expect(full.reachRatio).toBeLessThanOrEqual(1);

    const flipped = computeEdgeLeanPlacement({ direction: 'right' }, RIG, 1, -1);
    expect(flipped.localSide).toBe(-1);
    expect(flipped.spineRollRad).toBeCloseTo(-full.spineRollRad, 8);
    expect(flipped.lateralShiftM).toBeCloseTo(-full.lateralShiftM, 8);

    const half = computeEdgeLeanPlacement({ direction: 'right' }, RIG, 0.5, 1);
    expect(half.weight).toBe(0.5);
    expect(Math.abs(half.spineRollRad)).toBeCloseTo(Math.abs(full.spineRollRad) / 2, 8);
    expect(Math.abs(half.lateralShiftM)).toBeCloseTo(Math.sin(EDGE_LEAN_BASE_RAD * 0.5) * RIG.hipLocalY, 8);

    const zero = computeEdgeLeanPlacement({ direction: 'left' }, RIG, 0, 1);
    expect(zero).toMatchObject({ weight: 0, spineRollRad: 0, lateralShiftM: 0, reachRatio: 0, fallback: null });
    expect(zero.localSide).toBe(-1);
  });

  it('不同髋高/腿长与整体缩放：角度不变、侧移与腿长等比缩放且不超过安全可达比例', () => {
    const base = computeEdgeLeanPlacement({ direction: 'left' }, RIG, 1, 1);
    const tall = computeEdgeLeanPlacement({ direction: 'left' }, { hipLocalY: 1.8, legLengthM: 1.6 }, 1, 1);
    expect(tall.spineRollRad).toBeCloseTo(base.spineRollRad, 8);
    expect(tall.lateralShiftM).toBeCloseTo(base.lateralShiftM * 2, 8);
    expect(tall.reachRatio).toBeCloseTo(base.reachRatio, 8);
    expect(Math.abs(tall.spineRollRad)).toBeLessThanOrEqual(EDGE_LEAN_MAX_RAD);
    expect(tall.reachRatio).toBeLessThanOrEqual(1);
  });

  it('可达边界：腿长偏短时缩角并标记 clamped；腿长不足最小支撑比例时 fallback out-of-reach', () => {
    const shortLeg = computeEdgeLeanPlacement({ direction: 'right' }, { hipLocalY: 0.9, legLengthM: 0.18 }, 1, 1);
    expect(shortLeg.fallback).toBeNull();
    expect(shortLeg.clamped).toBe(true);
    expect(shortLeg.reachRatio).toBeCloseTo(1, 6);
    expect(shortLeg.weight).toBeLessThanOrEqual(1);
    expect(Math.abs(shortLeg.spineRollRad)).toBeLessThan(0.2);
    expect(Math.abs(shortLeg.lateralShiftM)).toBeLessThanOrEqual(0.18 * EDGE_LEAN_SAFE_REACH_RATIO + 1e-9);

    const impossible = computeEdgeLeanPlacement({ direction: 'right' }, { hipLocalY: 0.9, legLengthM: 0.01 }, 1, 1);
    expect(impossible).toMatchObject({ weight: 0, spineRollRad: 0, fallback: 'out-of-reach', localSide: 0 });
  });

  it('缺 rig/非法输入返回 fallback 站立且不产生旋转；mask 仅声明 spine+双腿', () => {
    const fallbacks = [
      computeEdgeLeanPlacement({ direction: 'right' }, null, 1, 1),
      computeEdgeLeanPlacement({ direction: 'right' }, { hipLocalY: 0, legLengthM: 0.8 }, 1, 1),
      computeEdgeLeanPlacement({ direction: 'right' }, { hipLocalY: 0.9, legLengthM: Number.NaN }, 1, 1),
      computeEdgeLeanPlacement({ direction: 'right' }, RIG, Number.NaN, 1),
      computeEdgeLeanPlacement({ direction: 'right' }, RIG, -0.1, 1),
      computeEdgeLeanPlacement({ direction: 'up' as never }, RIG, 1, 1),
      computeEdgeLeanPlacement(null, RIG, 1, 1),
      computeEdgeLeanPlacement({ direction: 'right' }, RIG, 1, 2 as never),
    ];
    for (const placement of fallbacks) {
      expect(placement.fallback).not.toBeNull();
      expect(placement.weight).toBe(0);
      expect(placement.spineRollRad).toBe(0);
      expect(placement.lateralShiftM).toBe(0);
    }
    expect(EDGE_LEAN_MASK).toEqual({ include: ['spine', 'leftLeg', 'rightLeg'] });
  });
});

describe('v7.11 Task 4：坐顶框脚端可达与缩放（复用 SeatAnchor 数学，TR-4.1）', () => {
  const feetReach = (feet: { left: { x: number; y: number; z: number }; right: { x: number; y: number; z: number } }, hip: { x: number; y: number; z: number }) =>
    Math.max(
      Math.hypot(feet.left.x - hip.x, feet.left.y - hip.y, feet.left.z - hip.z),
      Math.hypot(feet.right.x - hip.x, feet.right.y - hip.y, feet.right.z - hip.z),
    );

  it('不同髋高/腿长与整体缩放：下沉随髋高、坐垫随髋高、脚端不超过 0.98 安全腿长', () => {
    for (const rig of [
      { hipLocalY: 0.9, ankleLocalY: 0.05, legLengthM: 0.9 },
      { hipLocalY: 0.55, ankleLocalY: 0.03, legLengthM: 0.52 },
      { hipLocalY: 1.8, ankleLocalY: 0.1, legLengthM: 1.8 },
    ] satisfies SeatRig[]) {
      const hips = { x: 0, y: rig.hipLocalY, z: 0 };
      const ankles = {
        left: { x: -0.1, y: rig.ankleLocalY, z: 0 },
        right: { x: 0.1, y: rig.ankleLocalY, z: 0 },
      };
      const placement = computeSeatPlacement({ mode: 'sill' }, rig, hips, ankles);
      expect(placement.rootDropM).toBeCloseTo(
        rig.hipLocalY - (rig.ankleLocalY + rig.legLengthM * 0.5) - rig.hipLocalY * SEAT_FOOT_CLEARANCE_RATIO, 6,
      );
      // 局部目标相对髋部（IK 根）不超过 0.98 腿长；小腿垂直（y 差=小腿长，z 差=大腿长）
      expect(feetReach(placement.feet, hips)).toBeLessThanOrEqual(rig.legLengthM * 0.98 + 1e-9);
      expect(hips.y - placement.feet.left.y).toBeCloseTo(rig.legLengthM * 0.5, 8);
      expect(placement.feet.left.z - hips.z).toBeCloseTo(rig.legLengthM * 0.5, 8);
      expect(placement.feet.left.y - placement.rootDropM).toBeCloseTo(
        rig.ankleLocalY + rig.hipLocalY * SEAT_FOOT_CLEARANCE_RATIO, 8,
      );
      const prop = computeSeatProp('sill', rig);
      expect(prop.width).toBeCloseTo(rig.hipLocalY * 0.92, 8);
      // 整体缩放 2×：比例保持，脚端仍不超过安全腿长
      const scaled = computeSeatPlacement(
        { mode: 'sill' },
        { ...rig, hipLocalY: rig.hipLocalY * 2, legLengthM: rig.legLengthM * 2, ankleLocalY: rig.ankleLocalY * 2 },
        { ...hips, y: hips.y * 2 },
        { left: { ...ankles.left, x: ankles.left.x * 2, y: ankles.left.y * 2 }, right: { ...ankles.right, x: ankles.right.x * 2, y: ankles.right.y * 2 } },
      );
      expect(scaled.rootDropM).toBeCloseTo(placement.rootDropM * 2, 8);
      expect(feetReach(scaled.feet, { x: 0, y: hips.y * 2, z: 0 }))
        .toBeLessThanOrEqual(rig.legLengthM * 2 * 0.98 + 1e-9);
    }
  });

  it('可达边界：腿长不足/缺失 rig 禁用坐顶框回退站立；水平越界时只收水平距离不抬离地面', () => {
    const impossible = { hipLocalY: 0.9, ankleLocalY: 0.05, legLengthM: 0.3 };
    expect(canSitOnWindowEdge(impossible)).toBe(false);
    expect(canSitOnWindowEdge({ hipLocalY: 0.9, ankleLocalY: 0.05, legLengthM: 0.9 })).toBe(true);
    expect(canSitOnWindowEdge(null)).toBe(false);
    expect(canSitOnWindowEdge({ hipLocalY: Number.NaN, ankleLocalY: 0.05, legLengthM: 0.9 })).toBe(false);
    expect(canSitOnWindowEdge({ hipLocalY: 0.9, ankleLocalY: 0.05, legLengthM: 0 })).toBe(false);

    const rig = { hipLocalY: 0.9, ankleLocalY: 0.05, legLengthM: 0.9 };
    const placement = computeSeatPlacement(
      { mode: 'sill', dropRatio: 0.18 },
      rig,
      { x: 0, y: 0.9, z: 0 },
      { left: { x: -0.5, y: 0.05, z: 0 }, right: { x: 0.5, y: 0.05, z: 0 } },
    );
    const frameHip = { x: 0, y: 0.9 - placement.rootDropM, z: 0 };
    expect(feetReach(placement.feet, frameHip)).toBeLessThanOrEqual(rig.legLengthM * 0.98 + 1e-9);
    // desk 模式保地面高度，水平越界只收水平距离
    const desk = computeSeatPlacement(
      { mode: 'desk', dropRatio: 0.2 },
      rig,
      { x: 0, y: 0.9, z: 0 },
      { left: { x: -0.9, y: 0.05, z: 0 }, right: { x: 0.9, y: 0.05, z: 0 } },
    );
    expect(desk.feet.left.y).toBeCloseTo(rig.ankleLocalY, 8);
    expect(desk.feet.right.y).toBeCloseTo(rig.ankleLocalY, 8);
    expect(Math.abs(desk.feet.left.x)).toBeLessThan(0.9);
    expect(Math.abs(desk.feet.left.x)).toBeGreaterThan(0.4);
    expect(feetReach(desk.feet, { x: 0, y: 0.9 - desk.rootDropM, z: 0 }))
      .toBeLessThanOrEqual(rig.legLengthM * 0.98 + 1e-9);
  });
});
