/**
 * v7.8 Task 5：产品渲染层漫游步态（仅拥有腿/脚/髋根，复用 Task 2/3 步态与 IK）。
 * - 输入来自主进程实测 bounds 速度（经 PetRoamingMotionTracker 校验）而非只信目标速度；
 * - 上半身/脊柱/手臂完全不写，由 face/gaze/gesture/prop/script/sit 通道负责；
 * - 持物/坐姿/scriptBusy/行为/睡眠/抬起/预览/舞台移动时整层让位；
 * - 停止后按冻结 300ms 窗口收敛回 idle，之后不再写骨，交还正常待机。
 */
import type { VRM } from '@pixiv/three-vrm';
import type { PetRoamingMotionState } from '@wbfm/shared/pet';
import { captureGaitRig, type CapturedGaitRig } from '../locomotion-workbench-capture';
import { applyGaitPose, resetOwnedBaseline } from '../locomotion-workbench-pose';
import {
  createGaitProfile, createGaitState, stepGaitState,
  type GaitProfile, type GaitState,
} from '../gait-trajectory';
import { LOCOMOTION_ROOT_BONES, type LocomotionOwnership } from '../compat/ownership';

export const ROAMING_STOP_MAX_MS = 300;
const LOWER_BODY_OWNERSHIP: LocomotionOwnership = {
  legs: true, hipsRoot: true, upperBody: false, spine: false, arms: false,
  upperBodyYielded: true, activeStubs: ['upperBodyGesture'], ownedBones: [...LOCOMOTION_ROOT_BONES],
};

export interface RoamingBlockInput {
  sleeping: boolean;
  raised: boolean;
  seated: boolean;
  previewing: boolean;
  scriptBusy: boolean;
  behaviorBusy: boolean;
  accentBusy: boolean;
  reacting: boolean;
  stageMoving: boolean;
  propHold: boolean;
}

/** 表演/持物/坐姿等占用时让位（平移方向与 faceAway/attention 分离，不因它们阻塞）。 */
export function isRoamingGaitBlocked(input: RoamingBlockInput): boolean {
  return input.sleeping || input.raised || input.seated || input.previewing ||
    input.scriptBusy || input.behaviorBusy || input.accentBusy || input.reacting ||
    input.stageMoving || input.propHold;
}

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

export interface RoamingGaitSnapshot {
  ready: boolean;
  moving: boolean;
  settling: boolean;
  direction: 1 | -1;
  yaw: number;
  speed: number;
  phase: number | null;
  appliedFrames: number;
  dipToMeters: number;
}

export class RoamingGaitLayer {
  private readonly captured: CapturedGaitRig | null;
  private readonly profile: GaitProfile | null;
  private state: GaitState | null = null;
  private readonly cameraRef: { fov?: number; position?: { z?: number } };
  private moving = false;
  private settling = false;
  private settleMs = 0;
  private lastDirection: 1 | -1 = 1;
  private lastYaw = 0;
  private appliedFrames = 0;

  constructor(
    private readonly vrm: VRM,
    camera: { fov?: number; position?: { z?: number } },
    private readonly hostHeight = 481,
  ) {
    this.cameraRef = camera;
    this.captured = captureGaitRig(vrm);
    this.profile = this.captured ? createGaitProfile(this.captured.rig) : null;
    this.state = this.captured ? createGaitState(this.captured.rig) : null;
  }

  /** 相机在构造后由取景改为 z=3 等，必须按当前相机重算，不能锁死预取景值。 */
  private currentDipToMeters(): number {
    return deriveRoamingDipToMeters(this.cameraRef, this.hostHeight);
  }

  get ready(): boolean {
    return Boolean(this.captured && this.profile && this.state);
  }

  /** 当前帧是否将写腿/脚/髋根（供帧台账 claim；被占时让位不 claim）。 */
  willClaim(motion: PetRoamingMotionState | null, blocked: boolean): boolean {
    if (!this.ready || blocked) return false;
    return Boolean(motion?.moving) || this.moving || this.settling;
  }

  /** 在 VrmPoseLayer 写完身体后调用；返回本帧是否写入了 locomotion 通道。 */
  applyFrame(dt: number, motion: PetRoamingMotionState | null, blocked: boolean): boolean {
    if (!this.ready || !this.captured || !this.profile || !this.state) return false;
    if (blocked) {
      // 让位：不 reset 其它层已写的腿（坐姿/剧本会自己写），下一帧从当前状态安全退出
      this.moving = false;
      this.settling = false;
      this.settleMs = 0;
      return false;
    }
    const stepDt = Math.min(0.1, Math.max(0, Number.isFinite(dt) ? dt : 0));
    if (motion?.moving) {
      const direction: 1 | -1 = motion.direction === 0 ? this.lastDirection : motion.direction;
      this.lastDirection = direction;
      this.lastYaw = direction > 0 ? Math.PI / 2 : -Math.PI / 2;
      const speedWorld = Math.min(this.profile.maxSpeed,
        Math.max(0, motion.actualSpeedDip * this.currentDipToMeters()));
      this.moving = true;
      this.settling = false;
      this.settleMs = 0;
      return this.stepAndApply(stepDt, speedWorld);
    }
    if (this.moving || this.settling) {
      this.moving = false;
      this.settling = true;
      this.settleMs += stepDt * 1000;
      if (this.settleMs >= ROAMING_STOP_MAX_MS) {
        this.settling = false;
        this.settleMs = 0;
        return false;
      }
      const applied = this.stepAndApply(stepDt, 0);
      if (this.state.speed <= 1e-4 && this.state.speed === 0) {
        // 姿态已到双支撑 / speed=0：本帧写完，下一帧交还待机（≤300ms）
        const settled = applied && this.lastPoseSupportBoth();
        if (settled) { this.settling = false; this.settleMs = 0; }
      }
      return applied;
    }
    return false;
  }

  snapshot(): RoamingGaitSnapshot {
    return {
      ready: this.ready, moving: this.moving, settling: this.settling,
      direction: this.lastDirection, yaw: this.lastYaw, speed: this.state?.speed ?? 0,
      phase: this.state?.phase ?? null, appliedFrames: this.appliedFrames,
      dipToMeters: this.currentDipToMeters(),
    };
  }

  dispose(): void {
    this.moving = false;
    this.settling = false;
    if (this.captured) {
      resetOwnedBaseline(this.captured, LOWER_BODY_OWNERSHIP);
      this.vrm.scene.updateMatrixWorld(true);
    }
  }

  private lastSupportBoth = false;

  private lastPoseSupportBoth(): boolean {
    return this.lastSupportBoth;
  }

  private stepAndApply(dt: number, targetSpeed: number): boolean {
    if (!this.captured || !this.profile || !this.state) return false;
    const seeded: GaitState = { ...this.state, yaw: this.lastYaw };
    const next = stepGaitState(seeded, { speed: targetSpeed, turnRate: 0 }, dt, this.captured.rig, this.profile);
    if (!next) return false;
    this.state = next.state;
    this.lastSupportBoth = Boolean(next.pose.support.left.stance && next.pose.support.right.stance);
    const applied = applyGaitPose(this.captured, this.vrm.scene, next.pose, LOWER_BODY_OWNERSHIP);
    if (applied.errors === 0) this.appliedFrames += 1;
    return applied.errors === 0;
  }
}
