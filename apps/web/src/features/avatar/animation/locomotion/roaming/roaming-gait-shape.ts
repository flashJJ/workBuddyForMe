/**
 * 产品漫游步态外形修正（仅 RoamingGaitLayer 使用，不改 v7.8 冻结 profile 与隔离工装）。
 * - 手臂：按待机垂臂的手线把摆臂中心校到竖直，抵消仅前摆的屈肘偏置，前后摆幅对称；
 * - 小腿：延后摆动脚的抬升峰值并放大抬腿、延迟前送，让小腿在落地前呈扇形收拢再落地。
 */
import { normalizeGaitPhase } from '../gait-phase';
import type {
  GaitFootTarget, GaitPose, GaitProfile, GaitRigGeometry, GaitSide, GaitState,
} from '../gait-trajectory';

export const ROAMING_ARM_SWING_SCALE = 0.4;
export const ROAMING_SWING_LIFT_SCALE = 1.45;
export const ROAMING_SWING_LIFT_PEAK_DELAY = 1.8;
export const ROAMING_SWING_EASE_POWER = 1.7;
/** 摆臂中心偏置由「肩摆 ±A + 仅前摆屈肘」极值对称推导：b = 0.7619θ0 + 0.2381A。 */
export const ARM_CENTER_BASE_WEIGHT = 0.7619;
export const ARM_CENTER_SWING_WEIGHT = 0.2381;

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
  const lift = profile.swingHeight * ROAMING_SWING_LIFT_SCALE *
    Math.sin(Math.PI * Math.pow(u, ROAMING_SWING_LIFT_PEAK_DELAY));
  return {
    ...foot,
    target: {
      x: dx * c - dz * s,
      y: (rig.ankleHeight ?? 0) + lift,
      z: dx * s + dz * c,
    },
  };
}
