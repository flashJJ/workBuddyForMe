/**
 * v7.8 Task 2：程序化步态目标生成（纯逻辑，不依赖 three/VRM 控制器）。
 * 数学坐标：canonical ground frame，x 向左、y 向上（0 为站立踝基线）、z 向前；
 * 世界地面 x,z 用根位移与 yaw 合成；IK 由 gait-leg-solver 负责可达/软化。
 */
import { gaitSupportEvents, normalizeGaitPhase } from './gait-phase';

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
  support: { left: { stance: boolean; swing: boolean }; right: { stance: boolean; swing: boolean } };
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
const smoothstep = (t: number): number => t * t * (3 - 2 * t);
const wrapAngle = (value: number): number => Math.atan2(Math.sin(value), Math.cos(value));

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
    armSwingRad: 0.35, maxSpeed: 0.45, acceleration: 0.5, deceleration: 2.0,
    maxTurnRate: 1.8, stopSpeed: 0.05, stopSwingSpeedup: 1.5,
    ...overrides,
  };
  if (![profile.cadenceHz, profile.stanceDuty, profile.swingHeight, profile.hipBob, profile.hipSway,
    profile.armSwingRad, profile.maxSpeed, profile.acceleration, profile.deceleration,
    profile.maxTurnRate, profile.stopSpeed, profile.stopSwingSpeedup].every(finite)) return null;
  if (!(profile.cadenceHz > 0 && profile.cadenceHz <= 2.5)) return null;
  if (!(profile.stanceDuty >= 0.5 && profile.stanceDuty < 1)) return null;
  if (profile.swingHeight < 0 || profile.hipBob < 0 || profile.hipSway < 0 || profile.armSwingRad < 0) return null;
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

function localPhaseOf(phase: number, side: GaitSide): number {
  const normalized = normalizeGaitPhase(phase - (side === 'left' ? 0 : 0.5));
  return normalized ?? 0;
}

function worldToLocalXZ(world: GaitVec2, root: GaitVec2, yaw: number): GaitVec2 {
  const dx = world.x - root.x;
  const dz = world.z - root.z;
  const c = Math.cos(yaw), s = Math.sin(yaw);
  return { x: dx * c - dz * s, z: dx * s + dz * c };
}

/**  swung foot 落点预测：按当前 yaw/speed/turnRate 外推剩余摆动时间内的根位移与朝向。 */
function predictPlant(
  side: GaitSide,
  state: Pick<GaitState, 'root' | 'yaw' | 'speed' | 'turnRate'>,
  localPhase: number,
  rig: GaitRigGeometry,
  profile: GaitProfile,
): GaitVec2 {
  const duty = profile.stanceDuty;
  const u = clamp((localPhase - duty) / (1 - duty), 0, 1);
  const remainingCycles = (1 - u) * (1 - duty);
  const cadence = profile.cadenceHz * (state.speed <= profile.stopSpeed ? profile.stopSwingSpeedup : 1);
  const timeToLand = remainingCycles / Math.max(1e-6, cadence);
  const landingYaw = state.yaw + state.turnRate * timeToLand;
  const travel = state.speed * timeToLand;
  const stride = state.speed / profile.cadenceHz;
  const lead = 0.5 * duty * stride;
  const lateral = side === 'left' ? rig.footHalfWidth : -rig.footHalfWidth;
  const zLocal = (rig.footForwardOffset ?? 0) + lead;
  const rx = lateral * Math.cos(landingYaw) + zLocal * Math.sin(landingYaw);
  const rz = -lateral * Math.sin(landingYaw) + zLocal * Math.cos(landingYaw);
  return {
    x: state.root.x + Math.sin(state.yaw) * travel + rx,
    z: state.root.z + Math.cos(state.yaw) * travel + rz,
  };
}

function validateState(state: GaitState): boolean {
  if (!state || state.schema !== LOCOMOTION_GAIT_SCHEMA) return false;
  if (!state.root || ![state.atSeconds, state.phase, state.speed, state.yaw, state.turnRate,
    state.root.x, state.root.z].every(finite)) return false;
  if (state.atSeconds < 0 || state.speed < 0) return false;
  if (normalizeGaitPhase(state.phase) === null) return false;
  for (const side of ['left', 'right'] as const) {
    const foot = state.feet?.[side];
    if (!foot || !finite(foot.plant?.x) || !finite(foot.plant?.z)) return false;
    if (foot.swingFrom && (!finite(foot.swingFrom.x) || !finite(foot.swingFrom.z))) return false;
    if (foot.swingTo && (!finite(foot.swingTo.x) || !finite(foot.swingTo.z))) return false;
  }
  return true;
}

/**
 * 推进一帧：速度受加减速限制、yaw 受最大转向率限制、脚步只记录落点；
 * 支撑脚 plant 在支撑期保持不变（世界锁定），摆动脚沿平滑曲线从旧落点移到预测新落点。
 */
export function stepGaitState(
  previous: GaitState,
  command: GaitCommand,
  dtSeconds: number,
  rig: GaitRigGeometry,
  profile: GaitProfile,
): { state: GaitState; pose: GaitPose } | null {
  if (!validateState(previous) || !rig || !profile) return null;
  if (!finite(dtSeconds) || dtSeconds < 0 || dtSeconds > 0.25) return null;
  if (!command || !finite(command.speed) || command.speed < 0) return null;
  const turnInput = command.turnRate ?? 0;
  if (!finite(turnInput)) return null;
  const targetSpeed = clamp(command.speed, 0, profile.maxSpeed);
  const turnRate = clamp(turnInput, -profile.maxTurnRate, profile.maxTurnRate);
  const rate = targetSpeed >= previous.speed ? profile.acceleration : profile.deceleration;
  const speed = targetSpeed >= previous.speed
    ? Math.min(targetSpeed, previous.speed + rate * dtSeconds)
    : Math.max(targetSpeed, previous.speed - rate * dtSeconds);
  const yaw = wrapAngle(previous.yaw + turnRate * dtSeconds);
  const root = {
    x: previous.root.x + Math.sin(yaw) * speed * dtSeconds,
    z: previous.root.z + Math.cos(yaw) * speed * dtSeconds,
  };
  const prevSupport = gaitSupportEvents(previous.phase, profile.stanceDuty);
  if (!prevSupport) return null;
  const anySwingPrev = prevSupport.left.swing || prevSupport.right.swing;
  const drive = speed > 1e-6 || Math.abs(turnRate) > 1e-6 || anySwingPrev;
  const stopping = anySwingPrev && (targetSpeed < previous.speed || speed <= profile.stopSpeed);
  const cadence = profile.cadenceHz * (stopping ? profile.stopSwingSpeedup : 1);
  const nextPhase = normalizeGaitPhase(previous.phase + (drive ? cadence * dtSeconds : 0));
  if (nextPhase === null) return null;
  const base = { root, yaw, speed, turnRate, phase: nextPhase };
  const nextSupport = gaitSupportEvents(nextPhase, profile.stanceDuty);
  if (!nextSupport) return null;
  const feet: GaitState['feet'] = { left: previous.feet.left, right: previous.feet.right };
  const targetFeet = {} as GaitPose['feet'];
  const ankleHeight = rig.ankleHeight ?? 0;
  const duty = profile.stanceDuty;
  for (const side of ['left', 'right'] as const) {
    const prevLocal = localPhaseOf(previous.phase, side);
    const nextLocal = localPhaseOf(nextPhase, side);
    const wasStance = prevLocal < duty;
    const isStance = nextLocal < duty;
    const prevFoot = previous.feet[side];
    let nextFoot: GaitFootState;
    if (isStance) {
      if (wasStance) {
        nextFoot = prevFoot;
      } else {
        const plant = prevFoot.swingTo ?? predictPlant(side, base, nextLocal, rig, profile);
        nextFoot = { plant, swingFrom: null, swingTo: null };
      }
    } else if (!wasStance) {
      const swingFrom = prevFoot.swingFrom ?? prevFoot.plant;
      // 加速/减速/转向时每帧按当前状态重算落点，避免按旧速度外推导致落脚落后于根。
      const swingTo = predictPlant(side, base, nextLocal, rig, profile);
      nextFoot = { plant: prevFoot.plant, swingFrom, swingTo };
    } else {
      const swingFrom = { ...prevFoot.plant };
      nextFoot = {
        plant: prevFoot.plant, swingFrom,
        swingTo: predictPlant(side, base, nextLocal, rig, profile),
      };
    }
    feet[side] = nextFoot;
    if (isStance) {
      const local = worldToLocalXZ(nextFoot.plant, root, yaw);
      targetFeet[side] = {
        stance: true, localPhase: nextLocal,
        target: { x: local.x, y: ankleHeight, z: local.z },
      };
    } else {
      const u = clamp((nextLocal - duty) / (1 - duty), 0, 1);
      const eased = smoothstep(u);
      const from = nextFoot.swingFrom ?? nextFoot.plant;
      const to = nextFoot.swingTo ?? from;
      const world = { x: lerp(from.x, to.x, eased), z: lerp(from.z, to.z, eased) };
      const local = worldToLocalXZ(world, root, yaw);
      const lift = profile.swingHeight * Math.sin(Math.PI * u);
      targetFeet[side] = {
        stance: false, localPhase: nextLocal,
        target: { x: local.x, y: ankleHeight + lift, z: local.z },
      };
    }
  }
  const activity = clamp(Math.max(speed / profile.stopSpeed, Math.abs(turnRate) / 0.5), 0, 1);
  // 双支撑（phase 0/.5）髋部略低于站立高度，单支撑中期回到站立高度；便于前伸脚可达。
  const hipDrop = profile.hipBob * activity * (0.5 + 0.5 * Math.cos(4 * Math.PI * nextPhase));
  const sway = profile.hipSway * activity * Math.sin(2 * Math.PI * nextPhase);
  const armCos = profile.armSwingRad * activity * Math.cos(2 * Math.PI * nextPhase);
  const armSwing = {
    left: armCos === 0 ? 0 : -armCos,
    right: armCos === 0 ? 0 : armCos,
  };
  const state: GaitState = {
    schema: LOCOMOTION_GAIT_SCHEMA, atSeconds: previous.atSeconds + dtSeconds,
    phase: nextPhase, speed, yaw, turnRate, root, feet,
  };
  const pose: GaitPose = {
    schema: LOCOMOTION_GAIT_SCHEMA, atSeconds: state.atSeconds, phase: nextPhase, speed, yaw, turnRate, root,
    hip: { x: sway, y: rig.hipHeight - hipDrop, z: 0 },
    feet: targetFeet,
    armSwing,
    support: { left: { stance: nextSupport.left.stance, swing: nextSupport.left.swing },
      right: { stance: nextSupport.right.stance, swing: nextSupport.right.swing } },
  };
  return { state, pose };
}

/** canonical(x 左/y 上/z 前) → rig 场景局部坐标；VRM0/VRM1 通过显式轴向符号映射，不交换左右脚。 */
export function canonicalToRigPoint(
  point: GaitVec3,
  signs: RigAxisSigns,
  origin: Partial<GaitVec3> = {},
): GaitVec3 {
  return {
    x: (origin.x ?? 0) + point.x * signs.leftSign,
    y: (origin.y ?? 0) + point.y,
    z: (origin.z ?? 0) + point.z * signs.forwardSign,
  };
}
