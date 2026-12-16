/**
 * v7.8 Task 2：步态数据契约与默认配置（纯类型/参数校验，不依赖 three）。
 * 数学坐标：canonical ground frame，x 向左、y 向上（0 为站立踝基线）、z 向前。
 */
export const LOCOMOTION_GAIT_SCHEMA = '7.8-gait-trajectory-v1';
export type GaitSide = 'left' | 'right';

export interface GaitVec3 { x: number; y: number; z: number }
export interface GaitVec2 { x: number; z: number }
export interface GaitRigGeometry {
  hipHeight: number;
  upperLegLength: number;
  lowerLegLength: number;
  footHalfWidth: number;
  /** 站立时踝骨相对根中心的 z 偏移 */
  footForwardOffset?: number;
  /** 站立踝高；canonical y=0 为踝基线时保持 0 */
  ankleHeight?: number;
}
export interface RigAxisSigns { forwardSign: 1 | -1; leftSign: 1 | -1 }
export interface GaitProfile {
  cadenceHz: number;
  stanceDuty: number;
  swingHeight: number;
  hipBob: number;
  hipSway: number;
  armSwingRad: number;
  maxSpeed: number;
  acceleration: number;
  deceleration: number;
  maxTurnRate: number;
  stopSpeed: number;
  /** 停止收步时步频倍率，避免摆动脚长时间悬空 */
  stopSwingSpeedup: number;
  /** 摆动脚蹬离时脚尖向下（plantarflex）角度（rad） */
  toeOffRad: number;
  /** 摆动中段背屈（脚尖向上）角度（rad） */
  dorsiflexRad: number;
  /** 落地/支撑初期脚尖向上（脚跟先着地）角度（rad） */
  heelStrikeRad: number;
  /** 落地后脚跟放平所占的相位比例（< stanceDuty） */
  heelSettlePhase: number;
  /** 骨盆随步态左右旋转幅度（rad） */
  pelvisYawRad: number;
  /** 胸/脊柱反向旋转幅度（rad） */
  chestYawRad: number;
}
export interface GaitCommand { speed: number; turnRate?: number }

export interface GaitFootState { plant: GaitVec2; swingFrom: GaitVec2 | null; swingTo: GaitVec2 | null }
export interface GaitState {
  schema: typeof LOCOMOTION_GAIT_SCHEMA;
  atSeconds: number;
  phase: number;
  speed: number;
  yaw: number;
  turnRate: number;
  root: GaitVec2;
  feet: { left: GaitFootState; right: GaitFootState };
}
export interface GaitFootTarget {
  stance: boolean;
  localPhase: number;
  target: GaitVec3;
  /** 正 = 脚尖向上（背屈），负 = 脚尖向下（跖屈） */
  pitchRad: number;
}
export interface GaitPose {
  schema: typeof LOCOMOTION_GAIT_SCHEMA;
  atSeconds: number;
  phase: number;
  speed: number;
  yaw: number;
  turnRate: number;
  root: GaitVec2;
  hip: GaitVec3;
  feet: { left: GaitFootTarget; right: GaitFootTarget };
  armSwing: { left: number; right: number };
  /** 骨盆 yaw（世界 Y 轴，rad）与胸部/脊柱目标世界 yaw（相对站立，rad） */
  pelvisYawRad: number;
  chestYawRad: number;
  support: { left: { stance: boolean; swing: boolean }; right: { stance: boolean; swing: boolean } };
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function createGaitProfile(
  rig: GaitRigGeometry,
  overrides: Partial<GaitProfile> = {},
): GaitProfile | null {
  if (!rig || ![rig.hipHeight, rig.upperLegLength, rig.lowerLegLength, rig.footHalfWidth]
    .every((value) => finite(value) && value > 0)) return null;
  const leg = rig.upperLegLength + rig.lowerLegLength;
  const profile: GaitProfile = {
    cadenceHz: 1.0, stanceDuty: 0.6,
    swingHeight: 0.08 * leg, hipBob: 0.02 * rig.hipHeight, hipSway: 0.012 * leg,
    armSwingRad: 0.48, maxSpeed: 0.45, acceleration: 0.5, deceleration: 2.0,
    maxTurnRate: 1.8, stopSpeed: 0.05, stopSwingSpeedup: 1.5,
    toeOffRad: 0.22, dorsiflexRad: 0.1, heelStrikeRad: 0.12, heelSettlePhase: 0.08,
    pelvisYawRad: 0.07, chestYawRad: 0.1,
    ...overrides,
  };
  if (![profile.cadenceHz, profile.stanceDuty, profile.swingHeight, profile.hipBob, profile.hipSway,
    profile.armSwingRad, profile.maxSpeed, profile.acceleration, profile.deceleration,
    profile.maxTurnRate, profile.stopSpeed, profile.stopSwingSpeedup, profile.toeOffRad,
    profile.dorsiflexRad, profile.heelStrikeRad, profile.heelSettlePhase, profile.pelvisYawRad,
    profile.chestYawRad].every(finite)) return null;
  if (!(profile.cadenceHz > 0 && profile.cadenceHz <= 2.5)) return null;
  if (!(profile.stanceDuty >= 0.5 && profile.stanceDuty < 1)) return null;
  if (profile.swingHeight < 0 || profile.hipBob < 0 || profile.hipSway < 0 || profile.armSwingRad < 0) return null;
  if (profile.toeOffRad < 0 || profile.dorsiflexRad < 0 || profile.heelStrikeRad < 0 ||
    profile.pelvisYawRad < 0 || profile.chestYawRad < 0) return null;
  if (!(profile.heelSettlePhase >= 0 && profile.heelSettlePhase < profile.stanceDuty)) return null;
  if (!(profile.maxSpeed > 0 && profile.acceleration > 0 && profile.deceleration > 0 &&
    profile.maxTurnRate > 0 && profile.stopSpeed > 0)) return null;
  if (!(profile.stopSwingSpeedup >= 1 && profile.stopSwingSpeedup <= 3)) return null;
  const forwardOffset = rig.footForwardOffset ?? 0;
  const ankleHeight = rig.ankleHeight ?? 0;
  if (!finite(forwardOffset) || !finite(ankleHeight)) return null;
  return profile;
}

export function createGaitState(rig: GaitRigGeometry): GaitState | null {
  if (!rig || !(finite(rig.footHalfWidth) && rig.footHalfWidth > 0)) return null;
  const z = rig.footForwardOffset ?? 0;
  if (!finite(z)) return null;
  const half = rig.footHalfWidth;
  return {
    schema: LOCOMOTION_GAIT_SCHEMA, atSeconds: 0, phase: 0, speed: 0, yaw: 0, turnRate: 0,
    root: { x: 0, z: 0 },
    feet: {
      left: { plant: { x: half, z }, swingFrom: null, swingTo: null },
      right: { plant: { x: -half, z }, swingFrom: null, swingTo: null },
    },
  };
}
