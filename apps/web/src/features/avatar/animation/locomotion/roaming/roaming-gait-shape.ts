/**
 * 产品漫游步态外形修正（仅 RoamingGaitLayer 使用，不改 v7.8 冻结 profile 与隔离工装）。
 * - 手臂：按待机垂臂的手线把摆臂中心校到竖直，抵消仅前摆的屈肘偏置，前后摆幅对称；
 * - 小腿：延后摆动脚的抬升峰值并放大抬腿、延迟前送，让小腿在落地前呈扇形收拢再落地。
 */
import { normalizeGaitPhase } from '../gait-phase';
import { createGaitState } from '../gait-trajectory';
import type {
  GaitFootTarget, GaitPose, GaitProfile, GaitRigGeometry, GaitSide, GaitState,
} from '../gait-trajectory';
import { ROAMING_GAIT_PRESETS } from './roaming-gait-presets';

const ACTIVE_PRESET = ROAMING_GAIT_PRESETS.walk;
export const ROAMING_ARM_SWING_SCALE = ACTIVE_PRESET.armSwingScale;
export const ROAMING_SWING_LIFT_SCALE = ACTIVE_PRESET.swingLiftScale;
/** 摆动脚抬升峰值位置：快速抬起保证蹬离后小腿有屈曲空间，峰值后稳降形成收拢扇形。 */
export const ROAMING_SWING_LIFT_PEAK = ACTIVE_PRESET.swingLiftPeak;
export const ROAMING_SWING_EASE_POWER = ACTIVE_PRESET.swingEasePower;
/** 产品漫游步频缩放：与产品窗速 140dip/s 配套，保持长步幅同时避免步频过慢像慢动作。 */
export const ROAMING_CADENCE_SCALE = ACTIVE_PRESET.cadenceScale;
/** 最大步幅占腿长比例：保证蹬离与落脚两端都留在 IK 可达范围内。 */
export const ROAMING_MAX_STRIDE_RATIO = ACTIVE_PRESET.maxStrideRatio ?? 0.74;
/** 起走站立相位：双脚均在支撑期且已过脚跟放平（pitch=0），从静止起步不出现第一帧脚尖倾斜。 */
export const ROAMING_STANCE_START_PHASE = 0.595;
/** 摆臂中心偏置由「肩摆 ±A + 仅前摆屈肘」极值对称推导：b = 0.7619θ0 + 0.2381A。 */
export const ARM_CENTER_BASE_WEIGHT = 0.7619;
export const ARM_CENTER_SWING_WEIGHT = 0.2381;

/** 与 Task 1 相机投影标定同式：dipToMeters = 1 / (hostH / (2|z|tan(fov/2)))。 */
export function deriveRoamingDipToMeters(
  camera: { fov?: number; position?: { z?: number } }, hostHeight = 481,
): number {
  const fov = ((camera?.fov && camera.fov > 0 ? camera.fov : 35) * Math.PI) / 180;
  const z = Math.abs(camera?.position?.z ?? 3) || 3;
  const height = hostHeight > 0 ? hostHeight : 481;
  const pixels = height / (2 * z * Math.tan(fov / 2));
  return pixels > 0 ? 1 / pixels : 0.00393304;
}

export interface RoamingVec3 { x: number; y: number; z: number }
export interface RoamingArmEndpoints { shoulder: RoamingVec3; hand: RoamingVec3 }
export interface RoamingArmBias { left: number; right: number }

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (t: number): number => t * t * (3 - 2 * t);

/** 量待机垂臂手线相对竖直的前倾角（rad）：用于把摆臂中心对到竖直方向。 */
export function sagittalArmAngle(
  forward: RoamingVec3,
  arm: RoamingArmEndpoints | null,
): number {
  if (!arm) return 0;
  const down = arm.shoulder.y - arm.hand.y;
  if (!(down > 1e-6)) return 0;
  const dx = arm.hand.x - arm.shoulder.x;
  const dz = arm.hand.z - arm.shoulder.z;
  const fwd = dx * forward.x + dz * forward.z;
  return Math.atan2(fwd, down);
}

export function computeRoamingArmBias(
  forward: RoamingVec3,
  arms: { left: RoamingArmEndpoints | null; right: RoamingArmEndpoints | null },
  armSwingRad: number,
): RoamingArmBias {
  const amplitude = Math.max(0, armSwingRad) * ROAMING_ARM_SWING_SCALE;
  const biasOf = (arm: RoamingArmEndpoints | null): number => clamp(
    ARM_CENTER_BASE_WEIGHT * sagittalArmAngle(forward, arm) + ARM_CENTER_SWING_WEIGHT * amplitude,
    -0.2, 0.35,
  );
  return { left: biasOf(arms.left), right: biasOf(arms.right) };
}

export interface RoamingPoseShapeInput {
  pose: GaitPose;
  state: GaitState;
  rig: GaitRigGeometry;
  profile: GaitProfile;
  armBias: RoamingArmBias;
}

/** 按当前速度解析产品步频：默认放慢到 0.62×，只有速度超过可达步幅上限时才提速。 */
export function resolveRoamingGaitProfile(
  profile: GaitProfile,
  rig: GaitRigGeometry,
  speed: number,
): GaitProfile {
  const leg = rig.upperLegLength + rig.lowerLegLength;
  const maxStride = Math.max(1e-3, leg * ROAMING_MAX_STRIDE_RATIO);
  const wanted = profile.cadenceHz * ROAMING_CADENCE_SCALE;
  const reachable = Math.max(1e-3, Math.max(0, speed)) / maxStride;
  const cadenceHz = Math.max(wanted, reachable);
  return cadenceHz === profile.cadenceHz ? profile : { ...profile, cadenceHz };
}

/**
 * 起走站立态：双脚回到待机站立位（体侧 ±footHalfWidth、前向 footForwardOffset），
 * 根位移/相位清零并按新朝向写世界落点；避免沿用上一段漫游的旧根偏移造成第一帧双脚前移。
 */
export function createStandingRoamingState(rig: GaitRigGeometry, yaw: number): GaitState | null {
  const base = createGaitState(rig);
  if (!base) return null;
  const half = rig.footHalfWidth;
  const z = rig.footForwardOffset ?? 0;
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  const plant = (lx: number) => ({ x: lx * c + z * s, z: -lx * s + z * c });
  return {
    ...base,
    phase: ROAMING_STANCE_START_PHASE,
    speed: 0,
    turnRate: 0,
    root: { x: 0, z: 0 },
    yaw,
    feet: {
      left: { plant: plant(half), swingFrom: null, swingTo: null },
      right: { plant: plant(-half), swingFrom: null, swingTo: null },
    },
  };
}

export function shapeRoamingGaitPose(input: RoamingPoseShapeInput): GaitPose {
  const { pose, state, rig, profile, armBias } = input;
  const activity = clamp(
    Math.max(pose.speed / profile.stopSpeed, Math.abs(pose.turnRate) / 0.5), 0, 1,
  );
  return {
    ...pose,
    feet: {
      left: shapeSwingFoot('left', pose, state, rig, profile),
      right: shapeSwingFoot('right', pose, state, rig, profile),
    },
    armSwing: {
      left: pose.armSwing.left * ROAMING_ARM_SWING_SCALE - armBias.left * activity,
      right: pose.armSwing.right * ROAMING_ARM_SWING_SCALE - armBias.right * activity,
    },
  };
}

function shapeSwingFoot(
  side: GaitSide,
  pose: GaitPose,
  state: GaitState,
  rig: GaitRigGeometry,
  profile: GaitProfile,
): GaitFootTarget {
  const foot = pose.feet[side];
  const stateFoot = state.feet[side];
  if (foot.stance || !stateFoot.swingFrom || !stateFoot.swingTo) return foot;
  const localPhase = normalizeGaitPhase(pose.phase - (side === 'left' ? 0 : 0.5));
  if (localPhase === null) return foot;
  const duty = profile.stanceDuty;
  const u = clamp((localPhase - duty) / (1 - duty), 0, 1);
  const eased = Math.pow(smoothstep(u), ROAMING_SWING_EASE_POWER);
  const worldX = lerp(stateFoot.swingFrom.x, stateFoot.swingTo.x, eased);
  const worldZ = lerp(stateFoot.swingFrom.z, stateFoot.swingTo.z, eased);
  const c = Math.cos(pose.yaw);
  const s = Math.sin(pose.yaw);
  const dx = worldX - pose.root.x;
  const dz = worldZ - pose.root.z;
  const peak = ROAMING_SWING_LIFT_PEAK;
  const arc = u < peak
    ? Math.sin((Math.PI / 2) * (u / peak))
    : Math.cos((Math.PI / 2) * ((u - peak) / (1 - peak)));
  const lift = profile.swingHeight * ROAMING_SWING_LIFT_SCALE * arc;
  return {
    ...foot,
    target: {
      x: dx * c - dz * s,
      y: (rig.ankleHeight ?? 0) + lift,
      z: dx * s + dz * c,
    },
  };
}
