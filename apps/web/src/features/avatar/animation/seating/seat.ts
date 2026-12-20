/**
 * 坐姿高度锚点与脚踝端点目标（纯数学）。
 *
 * 只解决两件事，不碰骨骼：
 * 1. 髋部要下沉多少：sill 缺省按小腿长把髋落到「踝高 + 小腿长」，使小腿垂直落地；
 *    显式 dropRatio 时按比例覆盖；desk 仍按髋高比例。
 * 2. 脚踝端点在哪：sill 为真实坐姿几何（大腿水平前伸、双膝并拢、小腿垂直向下），
 *    desk 为站立脚踝高并收水平距离。
 */

export type SeatMode = 'sill' | 'desk';

export interface SeatAnchor {
  mode: SeatMode;
  /** 髋部下沉占站立髋高的比例；缺省见 DEFAULT_DROP_RATIO，0 = 站立 */
  dropRatio?: number;
}

/** 显式 dropRatio 缺省兜底：sill 已改为按小腿长自动下沉（落到踝高+小腿），desk 仍按髋高比例 */
export const DEFAULT_DROP_RATIO: Readonly<Record<SeatMode, number>> = {
  sill: 0.18,
  desk: 0.2,
};

/** 目标距离上限：不允许超过腿长，避免 IK 强行拉直 */
const MAX_REACH_RATIO = 0.98;
/** 坐窗沿脚底离宠物窗底留白（按髋高比例）：小腿垂直向下并前伸后避免透视把鞋尖推到窗口底外 */
export const SEAT_FOOT_CLEARANCE_RATIO = 0.12;

export interface SeatRig {
  /** 站立髋高（模型局部） */
  hipLocalY: number;
  /** 站立脚踝高（模型局部） */
  ankleLocalY: number;
  /** 髋 → 膝 → 踝两段长度之和 */
  legLengthM: number;
  /** 站立髋关节高（leftUpperLeg/rightUpperLeg 局部 y；缺省回退 hipLocalY） */
  hipJointLocalY?: number;
  /** 髋 → 膝长度（缺省按腿长一半近似） */
  thighLengthM?: number;
  /** 膝 → 踝长度（缺省按腿长减大腿长近似） */
  shinLengthM?: number;
  /** 演员局部坐标中前方：VRM0 通常 -1，VRM1 +1；缺省 +1 */
  forwardZ?: 1 | -1;
}

export interface SeatVec3 {
  x: number;
  y: number;
  z: number;
}

export interface SeatFootTargets {
  left: SeatVec3;
  right: SeatVec3;
}

export interface SeatPlacement {
  /** 场景根节点下沉距离（米，正数 = 下沉） */
  rootDropM: number;
  feet: SeatFootTargets;
}

/** 座位道具（坐面）尺寸：模型局部单位，按髋高缩放 */
export interface SeatPropSpec {
  /** 左右宽度（横向要露出一截，正面才看得出坐在沿上） */
  width: number;
  /** 前后进深 */
  depth: number;
  thickness: number;
  /** 髋中心到坐面的距离 */
  contactDropM: number;
  /** 坐面前缘离髋中心的距离：整体退到裙摆后方，避免从正面切过身体 */
  frontGapM: number;
  color: number;
}

/** 坐窗沿偏宽偏薄（像石台），坐桌沿略窄略厚（像木沿） */
const PROP: Readonly<Record<SeatMode, { width: number; depth: number; thickness: number; color: number }>> = {
  sill: { width: 0.92, depth: 0.46, thickness: 0.07, color: 0xd8cfc3 },
  desk: { width: 0.9, depth: 0.42, thickness: 0.09, color: 0xbe9a74 },
};
/** 坐面在髋中心下方：降到臀部，而不是卡在腰上 */
const CONTACT_DROP_RATIO = 0.13;
/** 前缘对齐髋中心（略让开 2% 髋高）：坐面要托住臀部，不能整块退到身后 */
const FRONT_GAP_RATIO = 0.02;

/** 坐面尺寸按站立髋高缩放，换模型自动适配 */
export function computeSeatProp(mode: SeatMode, rig: SeatRig): SeatPropSpec {
  const spec = PROP[mode];
  const h = rig.hipLocalY;
  return {
    width: h * spec.width,
    depth: h * spec.depth,
    thickness: h * spec.thickness,
    contactDropM: h * CONTACT_DROP_RATIO,
    frontGapM: h * FRONT_GAP_RATIO,
    color: spec.color,
  };
}

function clamp01(value: number, max: number): number {
  return Math.min(max, Math.max(0, value));
}

/** 把目标钳到腿长以内（相对髋部），超出的部分按比例缩回 */
export function clampToReach(target: SeatVec3, hip: SeatVec3, legLengthM: number): SeatVec3 {
  const dx = target.x - hip.x;
  const dy = target.y - hip.y;
  const dz = target.z - hip.z;
  const dist = Math.hypot(dx, dy, dz);
  const max = legLengthM * MAX_REACH_RATIO;
  if (dist <= max || dist < 1e-6) return target;
  const k = max / dist;
  return { x: hip.x + dx * k, y: hip.y + dy * k, z: hip.z + dz * k };
}

function positive(value: number | undefined): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0;
}

/**
 * @param hips 当前髋部（模型局部）
 * @param ankles 当前坐姿下的脚踝（模型局部），sill 仅借左右 x 方位决定双腿并拢方向
 */
export function computeSeatPlacement(
  anchor: SeatAnchor,
  rig: SeatRig,
  hips: SeatVec3,
  ankles: SeatFootTargets,
): SeatPlacement {
  if (anchor.mode === 'desk') {
    const ratio = clamp01(anchor.dropRatio ?? DEFAULT_DROP_RATIO.desk, 0.8);
    const rootDropM = Math.max(0, rig.hipLocalY * ratio);
    const frame = { x: hips.x, y: hips.y - rootDropM, z: hips.z };
    const feet: SeatFootTargets = {
      left: groundFoot(ankles.left, frame, rig.ankleLocalY, rig.legLengthM),
      right: groundFoot(ankles.right, frame, rig.ankleLocalY, rig.legLengthM),
    };
    return { rootDropM, feet };
  }
  // sill 真实坐姿：大腿水平前伸、小腿垂直向下；双膝并拢但不外扩
  const legTotal = Math.max(1e-6, rig.legLengthM);
  const thigh = positive(rig.thighLengthM) ? rig.thighLengthM : legTotal * 0.5;
  const shin = positive(rig.shinLengthM) ? rig.shinLengthM : Math.max(1e-6, legTotal - thigh);
  const explicitRatio = anchor.dropRatio !== undefined && Number.isFinite(anchor.dropRatio)
    ? clamp01(anchor.dropRatio, 0.8) : null;
  const hipJointY = positive(rig.hipJointLocalY) ? rig.hipJointLocalY : rig.hipLocalY;
  const footClearance = rig.hipLocalY * SEAT_FOOT_CLEARANCE_RATIO;
  const rootDropM = explicitRatio !== null
    ? Math.max(0, rig.hipLocalY * explicitRatio)
    : Math.min(rig.hipLocalY * 0.8,
      Math.max(0, hipJointY - (Math.max(0, rig.ankleLocalY) + shin) - footClearance));
  // feet 是注入前的模型局部坐标；root 下沉由姿态层统一叠加到 scene.position.y。
  // 大腿水平：踝目标 y = 髋关节局部 y - 小腿长（膝与髋同高）；自动下沉后脚世界高落回站立踝高。
  const footY = hipJointY - shin;
  const forwardZ = rig.forwardZ ?? 1;
  const leftDelta = ankles.left.x - hips.x;
  const rightDelta = ankles.right.x - hips.x;
  const leftSign = Math.abs(leftDelta) > 1e-4
    ? Math.sign(leftDelta)
    : (Math.abs(rightDelta) > 1e-4 ? -Math.sign(rightDelta) : -1);
  const rawSpread = Math.max(Math.abs(leftDelta), Math.abs(rightDelta));
  const spread = Math.min(rawSpread > 1e-4 ? rawSpread : rig.hipLocalY * 0.04, rig.hipLocalY * 0.055);
  const hipRoot: SeatVec3 = { x: hips.x, y: hipJointY, z: hips.z };
  const sideFor = (side: -1 | 1): SeatVec3 => clampToReach({
    x: hips.x + side * spread,
    y: footY,
    z: hips.z + forwardZ * thigh,
  }, hipRoot, rig.legLengthM);
  return {
    rootDropM,
    feet: {
      left: sideFor(leftSign < 0 ? -1 : 1),
      right: sideFor(leftSign < 0 ? 1 : -1),
    },
  };
}

/**
 * 落地脚：先保住地面高度，再把前后偏移缩到可达范围。
 * 直接 clamp 整条向量会把脚抬离地面（看起来像悬空），这里只收水平距离。
 */
function groundFoot(foot: SeatVec3, frame: SeatVec3, footY: number, legLengthM: number): SeatVec3 {
  const max = legLengthM * MAX_REACH_RATIO;
  const dy = footY - frame.y;
  const maxHoriz = Math.sqrt(Math.max(0, max * max - dy * dy));
  const dx = foot.x - frame.x;
  const dz = foot.z - frame.z;
  const horiz = Math.hypot(dx, dz);
  const k = horiz > maxHoriz && horiz > 1e-6 ? maxHoriz / horiz : 1;
  return { x: frame.x + dx * k, y: footY, z: frame.z + dz * k };
}
