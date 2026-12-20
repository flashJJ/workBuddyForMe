/**
 * v7.11 Task 4：窗口边缘锚点 → 坐姿/靠边参数（纯数学，无 THREE/骨骼依赖）。
 *
 * - 主进程只发模型无关的 edge/contact/generation；这里统一映射为现有 SeatAnchor（top→sill）
 *   或受控侧靠 lean 目标（left/right），不读取窗口屏幕 y 直接写骨骼或 root；
 * - lean 角度/侧移按髋高与腿长可达上限钳制，缺 rig/越界/非法输入显式 fallback 站立；
 * - root 位移仍由 VrmPoseLayer 唯一入口叠加，本模块只产出参数。
 */
import type { PetWindowAnchorStateEvent } from '@wbfm/shared/pet';
import type { BoneMask } from '../contracts';
import type { SeatAnchor, SeatRig } from './seat';

/** 淡入/淡出权重时长（秒）：沿用 VrmSeating BLEND_S 冻结值 */
export const EDGE_LEAN_FADE_S = 0.35;
/** 基础侧倾角（rad，约 11.5°） */
export const EDGE_LEAN_BASE_RAD = 0.2;
/** 允许的最大侧倾角（rad，约 14.9°） */
export const EDGE_LEAN_MAX_RAD = 0.26;
/** 足端安全可达比例上限：不超过冻结腿长的 98% */
export const EDGE_SEAT_SAFE_REACH_RATIO = 0.98;
export const EDGE_LEAN_SAFE_REACH_RATIO = EDGE_SEAT_SAFE_REACH_RATIO;

/** 站立髋-踝竖直跨度相对两段腿长之和的允许上限（由三角不等式恒 ≤ 腿长；异常短腿模型拒绝坐姿） */
const EDGE_SEAT_RIG_MAX_SPAN_RATIO = 1;

/** 坐顶框前能力校验：rig 必须有效且站立跨度不超过腿长之和；异常模型回退站立不强行拉伸。 */
export function canSitOnWindowEdge(rig: SeatRig | null | undefined): boolean {
  if (!rig || !finite(rig.hipLocalY) || !finite(rig.ankleLocalY) || !finite(rig.legLengthM)) return false;
  if (rig.hipLocalY <= 0 || rig.legLengthM <= 0) return false;
  const hipJointY = rig.hipJointLocalY !== undefined && finite(rig.hipJointLocalY) && rig.hipJointLocalY > 0
    ? rig.hipJointLocalY : rig.hipLocalY;
  const standingSpan = Math.max(0, hipJointY - rig.ankleLocalY);
  return standingSpan <= rig.legLengthM * EDGE_SEAT_RIG_MAX_SPAN_RATIO + 1e-6;
}
/** 明确 lean 拥有的骨骼组 mask（与坐姿同域；root 仍由 VrmPoseLayer 写） */
export const EDGE_LEAN_MASK: BoneMask = {
  include: ['spine', 'leftLeg', 'rightLeg'],
};

export type WindowEdgeLeanDirection = 'left' | 'right';

export interface WindowEdgeContactPose {
  offsetX: number;
  offsetY: number;
  toleranceDip: number;
}

export interface WindowEdgeSitPose {
  kind: 'sit';
  edge: 'top';
  anchor: SeatAnchor;
  contact: WindowEdgeContactPose;
  anchorGeneration: number;
  petWindowGeneration: number;
  movementId: string | null;
}

export interface WindowEdgeLeanPose {
  kind: 'lean';
  edge: 'left' | 'right';
  lean: EdgeLeanTarget;
  contact: WindowEdgeContactPose;
  anchorGeneration: number;
  petWindowGeneration: number;
  movementId: string | null;
}

export type WindowEdgeSeatPose = WindowEdgeSitPose | WindowEdgeLeanPose;

export interface EdgeLeanTarget {
  /** 向窗口方向侧倾：屏幕/世界 x 轴的左或右 */
  direction: WindowEdgeLeanDirection;
}

export interface EdgeLeanRig {
  hipLocalY: number;
  legLengthM: number;
}

export type EdgeLeanFallback = 'invalid-input' | 'rig-unavailable' | 'out-of-reach';

export interface EdgeLeanPlacement {
  weight: number;
  /** 模型局部 +X 方向的侧倾符号；0 = 无侧倾 */
  localSide: -1 | 0 | 1;
  /** 写 spine 局部 Z 轴的旋转角（rad） */
  spineRollRad: number;
  /** 髋部横向偏移量（米，正负依 localSide；仅诊断/接触参考，不写 root） */
  lateralShiftM: number;
  /** 侧移 / 安全可达距离 */
  reachRatio: number;
  clamped: boolean;
  fallback: EdgeLeanFallback | null;
}

const finite = (value: unknown): value is number =>
  typeof value === 'number' && Number.isFinite(value);

/**
 * attached 状态 → 坐/靠参数；非 attached、缺边/缺接触、非法 generation 一律返回 null（不设置姿态）。
 * 边语义：edge='left'（目标窗口左边缘，桌宠在其左侧）→ 朝屏幕右靠；edge='right' → 朝屏幕左靠。
 */
export function mapWindowAnchorToEdgePose(
  state: PetWindowAnchorStateEvent | null | undefined,
): WindowEdgeSeatPose | null {
  if (!state || typeof state !== 'object' || state.status !== 'attached') return null;
  if (!Number.isInteger(state.anchorGeneration) || state.anchorGeneration <= 0) return null;
  if (!Number.isInteger(state.petWindowGeneration) || state.petWindowGeneration < 0) return null;
  const edge = state.edge;
  if (edge !== 'top' && edge !== 'left' && edge !== 'right') return null;
  const raw = state.contact as { offsetX?: unknown; offsetY?: unknown; contactToleranceDip?: unknown } | null | undefined;
  if (!raw || !finite(raw.offsetX) || !finite(raw.offsetY) || !finite(raw.contactToleranceDip)) return null;
  if (raw.contactToleranceDip < 0 || raw.contactToleranceDip > 64) return null;
  const contact: WindowEdgeContactPose = {
    offsetX: raw.offsetX, offsetY: raw.offsetY, toleranceDip: raw.contactToleranceDip,
  };
  const base = {
    contact,
    anchorGeneration: state.anchorGeneration,
    petWindowGeneration: state.petWindowGeneration,
    movementId: typeof state.movementId === 'string' ? state.movementId : null,
  };
  if (edge === 'top') {
    // 不写死 dropRatio：由坐姿数学按小腿长自动下沉，使小腿垂直落地、大腿水平前伸
    return { kind: 'sit', edge: 'top', anchor: { mode: 'sill' }, ...base };
  }
  return {
    kind: 'lean',
    edge,
    lean: { direction: edge === 'left' ? 'right' : 'left' },
    ...base,
  };
}

function fallbackPlacement(reason: EdgeLeanFallback): EdgeLeanPlacement {
  return {
    weight: 0, localSide: 0, spineRollRad: 0, lateralShiftM: 0,
    reachRatio: 0, clamped: false, fallback: reason,
  };
}

/**
 * 受控侧靠纯计算：目标方向按 screen/world 左右给出，经 modelRightSign 换算模型局部侧；
 * 侧移超出安全腿长可达则缩小角度并标记 clamped，无法安全靠立则 fallback out-of-reach。
 */
export function computeEdgeLeanPlacement(
  target: EdgeLeanTarget | null | undefined,
  rig: EdgeLeanRig | null | undefined,
  weight: number,
  modelRightSign: 1 | -1 = 1,
): EdgeLeanPlacement {
  if (weight < 0 || !finite(weight) || (modelRightSign !== 1 && modelRightSign !== -1) ||
      !target || (target.direction !== 'left' && target.direction !== 'right')) {
    return fallbackPlacement('invalid-input');
  }
  if (!rig || !finite(rig.hipLocalY) || !finite(rig.legLengthM) ||
      rig.hipLocalY <= 0 || rig.legLengthM <= 0) {
    return fallbackPlacement('rig-unavailable');
  }
  const clampedWeight = Math.min(1, weight);
  const signed = (target.direction === 'right' ? 1 : -1) * modelRightSign;
  const localSide = Math.sign(signed) as -1 | 1;
  if (clampedWeight <= 0) {
    return {
      weight: 0, localSide, spineRollRad: 0, lateralShiftM: 0,
      reachRatio: 0, clamped: false, fallback: null,
    };
  }
  const maxReach = rig.legLengthM * EDGE_LEAN_SAFE_REACH_RATIO;
  const wanted = Math.min(EDGE_LEAN_BASE_RAD, EDGE_LEAN_MAX_RAD) * clampedWeight;
  let angle = wanted;
  let clamped = false;
  if (Math.sin(angle) * rig.hipLocalY > maxReach) {
    const ratio = maxReach / rig.hipLocalY;
    if (!(ratio >= 0.05)) return fallbackPlacement('out-of-reach');
    angle = Math.min(angle, Math.asin(Math.min(1, ratio)));
    clamped = true;
  }
  const shiftAbs = Math.sin(angle) * rig.hipLocalY;
  return {
    weight: clampedWeight,
    localSide,
    // 绕模型局部 +Z 正转使 +Y 倒向 -X，故目标侧为正时取负角
    spineRollRad: -localSide * angle,
    lateralShiftM: localSide * shiftAbs,
    reachRatio: Math.min(1, shiftAbs / Math.max(1e-6, maxReach)),
    clamped,
    fallback: null,
  };
}
