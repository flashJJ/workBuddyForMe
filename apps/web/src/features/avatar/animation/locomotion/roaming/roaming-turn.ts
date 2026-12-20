/**
 * 桌宠漫游朝向过渡（v7.10 后续）：起走前先原地平滑转身到行走朝向，停止时在 300ms 预算内转回待机朝向。
 * 仅产品层使用，不改变冻结步态 profile/工装。
 */
import { stepGaitState, type GaitPose, type GaitProfile, type GaitRigGeometry, type GaitState } from '../gait-trajectory';
import { applyGaitPose } from '../locomotion-workbench-pose';
import type { CapturedGaitRig } from '../locomotion-workbench-capture';
import type { LocomotionOwnership } from '../compat/ownership';
import {
  createStandingRoamingState, shapeRoamingGaitPose, type RoamingArmBias,
} from './roaming-gait-shape';

/** 起走前原地转身时长（ms）：放慢到肉眼清晰的转身动作，避免从正面瞬间切到行走侧面。 */
export const ROAMING_TURN_MS = 700;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));
const smoothstep = (value: number): number => {
  const t = clamp01(value);
  return t * t * (3 - 2 * t);
};

export function pivotYaw(fromYaw: number, toYaw: number, progress: number): number {
  return fromYaw + (toYaw - fromYaw) * smoothstep(progress);
}

/** 转向进度状态机（起走前转身用；停止回转用 pivotYaw + 剩余预算）。 */
export class RoamingYawPivot {
  private fromYaw = 0;
  private toYaw = 0;
  private elapsedMs = 0;
  private activeFlag = false;

  get active(): boolean { return this.activeFlag; }
  get target(): number { return this.toYaw; }

  reset(): void {
    this.fromYaw = 0;
    this.toYaw = 0;
    this.elapsedMs = 0;
    this.activeFlag = false;
  }

  start(fromYaw: number, toYaw: number): void {
    this.fromYaw = fromYaw;
    this.toYaw = toYaw;
    this.elapsedMs = 0;
    this.activeFlag = Math.abs(toYaw - fromYaw) > 1e-4;
  }

  advance(dtMs: number): { yaw: number; done: boolean } {
    if (!this.activeFlag) return { yaw: this.toYaw, done: true };
    this.elapsedMs += Math.max(0, dtMs);
    const progress = this.elapsedMs / ROAMING_TURN_MS;
    if (progress >= 1) {
      this.activeFlag = false;
      return { yaw: this.toYaw, done: true };
    }
    return { yaw: pivotYaw(this.fromYaw, this.toYaw, progress), done: false };
  }
}

export interface StandingPivotPose {
  state: GaitState;
  pose: GaitPose;
}

/** 朝向 yaw 的原地站立姿态（双脚支撑、不前进、pitch=0），供转身/回转写入骨骼。 */
export function buildStandingPivotPose(
  rig: GaitRigGeometry,
  profile: GaitProfile,
  yaw: number,
  armBias: RoamingArmBias,
  standingHipHeight: number,
): StandingPivotPose | null {
  const state = createStandingRoamingState(rig, yaw);
  if (!state) return null;
  const stepped = stepGaitState(state, { speed: 0, turnRate: 0 }, 0, rig, profile);
  if (!stepped) return null;
  // 原地转身是站立姿态：髋高用捕获的站立髋高（不套用步态 0.985×腿长的下沉量，避免多轮转身累计下沉）
  const pose: GaitPose = {
    ...stepped.pose,
    hip: { ...stepped.pose.hip, y: standingHipHeight },
  };
  return {
    state: stepped.state,
    pose: shapeRoamingGaitPose({ pose, state: stepped.state, rig, profile, armBias }),
  };
}

/** 应用原地站立转身姿态到骨骼；返回新状态与是否无错误写入。 */
export function applyStandingPivotPose(
  captured: CapturedGaitRig,
  scene: Parameters<typeof applyGaitPose>[1],
  profile: GaitProfile,
  yaw: number,
  armBias: RoamingArmBias,
  ownership: LocomotionOwnership,
): { state: GaitState; applied: boolean } | null {
  const built = buildStandingPivotPose(captured.rig, profile, yaw, armBias, captured.standingHipHeight);
  if (!built) return null;
  const result = applyGaitPose(captured, scene, built.pose, ownership);
  return { state: built.state, applied: result.errors === 0 };
}
