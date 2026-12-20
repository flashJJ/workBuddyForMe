/**
 * 真实座椅目标：场景/演员局部坐标中的座面、落脚与朝向。
 * 本模块不接触 THREE 或骨骼，便于用不同腿长与椅高做判伪测试。
 */
import { clampToReach, type SeatVec3 } from './seat';

export type SeatTargetSource = 'prop' | 'debug';

export interface SeatTarget {
  mode: 'chair';
  source: SeatTargetSource;
  /** 座面中心；y 是实际世界座面换算到演员场景局部后的高度 */
  seat: SeatVec3;
  /** 地板平面在演员局部坐标中的高度；脚踝目标 = floorY + rig.ankleLocalY。 */
  floorY: number;
  /** 角色入座后面向的场景 Y 旋转；0 = 面向观众 */
  yaw?: number;
  /** 臀部相对座面中心的前后偏移，正数向角色背后 */
  hipBackOffset?: number;
  /** 左右脚相对髋中心的水平间距 */
  footSpread?: number;
  /** 落脚相对膝盖的前后偏移；正值向角色前方 */
  footForward?: number;
  /** 可选：腿长覆盖，缺省使用 captureRig 的两段长度 */
  legLengthM?: number;
}

export interface ChairSeatRig {
  hipLocalY: number;
  ankleLocalY: number;
  legLengthM: number;
  /** 演员局部坐标中膝盖/脚尖的前向：VRM0 通常 -1，VRM1 +1。 */
  forwardZ?: 1 | -1;
  hipJointLocalY?: number;
  thighLengthM?: number;
  shinLengthM?: number;
}

export interface ChairPlacement {
  rootDropM: number;
  feet: { left: SeatVec3; right: SeatVec3 };
  /** 预期坐姿髋部高度（未乘淡入权重） */
  hipY: number;
  reasons: string[];
}

const DEFAULT_HIP_TO_SEAT = 0.1;
const DEFAULT_FOOT_SPREAD = 0.22;
/** 脚前伸量按腿长比例：太小会让大腿垂直下垂、膝盖低于座面。 */
const FOOT_FORWARD_RATIO = 0.48;
const MAX_HIP_DROP_RATIO = 0.42;
const MIN_SEAT_Y = 0.12;
const MAX_SEAT_Y = 0.85;

function finite(value: number | undefined, fallback: number): number {
  return value !== undefined && Number.isFinite(value) ? value : fallback;
}

/** 座面过高/过低必须显式降级，不能把角色拉到腿够不到的位置。 */
export function validateSeatTarget(target: SeatTarget, rig: ChairSeatRig): string | null {
  if (!Number.isFinite(target.seat.x) || !Number.isFinite(target.seat.z)) return 'seat-xz-invalid';
  if (!Number.isFinite(target.seat.y) || target.seat.y < MIN_SEAT_Y || target.seat.y > MAX_SEAT_Y) {
    return 'seat-height-out-of-range';
  }
  if (!(rig.legLengthM > 0) || !(rig.hipLocalY > 0)) return 'rig-unavailable';
  const desiredHipY = target.seat.y + DEFAULT_HIP_TO_SEAT;
  if (desiredHipY > rig.hipLocalY * 0.85) return 'seat-too-high-for-avatar';
  const requiredDrop = rig.hipLocalY - desiredHipY;
  if (requiredDrop > rig.hipLocalY * MAX_HIP_DROP_RATIO) return 'seat-too-low-for-avatar';
  return null;
}

/**
 * 计算实际下沉与双脚目标。
 *
 * 约定：演员局部 +z 朝观众，入座时脚相对髋部略向前；
 * 不使用模型局部正负号猜测朝向，调用方传入的脚踝 x/z 只用于保持左右脚差异。
 */
export function computeChairPlacement(
  target: SeatTarget,
  rig: ChairSeatRig,
  hips: SeatVec3,
  ankles: { left: SeatVec3; right: SeatVec3 },
): ChairPlacement {
  const reasons: string[] = [];
  const invalid = validateSeatTarget(target, rig);
  if (invalid) {
    return { rootDropM: 0, feet: ankles, hipY: hips.y, reasons: [invalid] };
  }
  const hipToSeat = DEFAULT_HIP_TO_SEAT;
  const desiredHipY = target.seat.y + hipToSeat;
  const requestedDrop = Math.max(0, rig.hipLocalY - desiredHipY);
  const maxDrop = rig.hipLocalY * MAX_HIP_DROP_RATIO;
  const rootDropM = Math.min(requestedDrop, maxDrop);
  if (requestedDrop > maxDrop) reasons.push('drop-clamped');
  const hipY = hips.y - rootDropM;
  const spread = finite(target.footSpread, DEFAULT_FOOT_SPREAD);
  const forward = finite(target.footForward, rig.legLengthM * FOOT_FORWARD_RATIO);
  const forwardZ = rig.forwardZ ?? 1;
  const leftSign = ankles.left.x >= hips.x ? 1 : -1;
  const footY = rig.ankleLocalY + rootDropM;
  const makeFoot = (side: -1 | 1): SeatVec3 => {
    const desired = {
      x: hips.x + side * leftSign * spread / 2,
      y: footY,
      z: hips.z + forwardZ * forward,
    };
    // 水平不可达时只收 x/z，不把脚抬离地面；距离以预期髋部为中心。
    const framedHip = { x: hips.x, y: hipY, z: hips.z };
    const dy = footY - hipY;
    const max = rig.legLengthM * 0.96;
    const maxHoriz = Math.sqrt(Math.max(0, max * max - dy * dy));
    const dx = desired.x - framedHip.x;
    const dz = desired.z - framedHip.z;
    const horiz = Math.hypot(dx, dz);
    if (horiz > maxHoriz && horiz > 1e-6) {
      const k = maxHoriz / horiz;
      desired.x = framedHip.x + dx * k;
      desired.z = framedHip.z + dz * k;
      reasons.push('foot-reach-clamped');
    }
    return clampToReach(desired, framedHip, rig.legLengthM);
  };
  return {
    rootDropM,
    hipY,
    feet: { left: makeFoot(1), right: makeFoot(-1) },
    reasons: [...new Set(reasons)],
  };
}
