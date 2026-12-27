/**
 * v7.8 Task 5：产品渲染层漫游步态（仅拥有腿/脚/髋根，复用 Task 2/3 步态与 IK）。
 * - 输入来自主进程实测 bounds 速度（经 PetRoamingMotionTracker 校验）而非只信目标速度；
 * - 脊柱继续让给 gaze/pose；手臂在无 gesture/prop/script 时由本层反向摆动；
 * - 持物/坐姿/scriptBusy/行为/睡眠/抬起/预览/舞台移动时整层让位；
 * - 停止后按冻结 300ms 窗口收敛回 idle，之后不再写骨，交还正常待机。
 */
import type { VRM } from '@pixiv/three-vrm';
import type { PetRoamingMotionState } from '@wbfm/shared/pet';
import { captureGaitRig, type CapturedGaitRig } from '../locomotion-workbench-capture';
import {
  applyGaitPose, resetOwnedBaseline, restoreOwnedPose, snapshotOwnedPose,
} from '../locomotion-workbench-pose';
import {
  createGaitProfile, createGaitState, stepGaitState,
  type GaitProfile, type GaitState,
} from '../gait-trajectory';
import { LOCOMOTION_ROOT_BONES, LOCOMOTION_UPPER_BONES, type LocomotionOwnership } from '../compat/ownership';
import {
  createStandingRoamingState, deriveRoamingDipToMeters, resolveRoamingGaitProfile,
  ROAMING_ARM_SWING_SCALE, shapeRoamingGaitPose, type RoamingArmBias,
} from './roaming-gait-shape';
import { measureRoamingArmBias } from './roaming-arm-bias';
import { applyStandingPivotPose, pivotYaw, RoamingYawPivot } from './roaming-turn';

export { deriveRoamingDipToMeters, ROAMING_ARM_SWING_SCALE };
export const ROAMING_STOP_MAX_MS = 300;
/**
 * 产品帧里 gaze/attention 可能常驻：脊柱仍让给 gaze/pose 通道；
 * 但手臂没有 prop/script/gesture（blocked 已排除），允许反向摆动。
 */
const LEGS_ONLY_OWNERSHIP: LocomotionOwnership = {
  legs: true, hipsRoot: true, upperBody: false, spine: false, arms: false,
  upperBodyYielded: true, activeStubs: ['upperBodyGesture'], ownedBones: [...LOCOMOTION_ROOT_BONES],
};
const ARMS_SWING_OWNERSHIP: LocomotionOwnership = {
  ...LEGS_ONLY_OWNERSHIP,
  upperBody: true, arms: true, activeStubs: ['gaze'],
  ownedBones: [...LOCOMOTION_ROOT_BONES, ...LOCOMOTION_UPPER_BONES.filter((name) => name !== 'spine')],
};

interface RoamingBlockInput {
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

interface RoamingGaitSnapshot {
  ready: boolean;
  moving: boolean;
  settling: boolean;
  direction: 1 | -1;
  yaw: number;
  speed: number;
  phase: number | null;
  appliedFrames: number;
  dipToMeters: number;
  blocked: boolean;
}

export class RoamingGaitLayer {
  private captured: CapturedGaitRig | null = null;
  private profile: GaitProfile | null = null;
  private state: GaitState | null = null;
  private readonly cameraRef: { fov?: number; position?: { z?: number } };
  private moving = false;
  private settling = false;
  private settleMs = 0;
  private lastDirection: 1 | -1 = 1;
  private lastYaw = 0;
  private appliedFrames = 0;
  private blocked = false;
  private baselineMovementId: string | null = null;
  private armBias: RoamingArmBias = { left: 0, right: 0 };
  private idleBaselineCaptured = false;
  private readonly yawPivot = new RoamingYawPivot();
  private turnBack = false;
  private turnBackFromYaw = 0;
  private turnBackStartMs = 0;

  constructor(
    private readonly vrm: VRM,
    camera: { fov?: number; position?: { z?: number } },
    private readonly hostHeight = 481,
  ) {
    this.cameraRef = camera;
  }

  /**
   * 必须在 scene.add + fitVrmToCamera/chibi 之后调用：捕获的是场景缩放/位移后的
   * 世界坐标、骨长和地面。构造时 scene 尚未入场景，提前捕获会把未缩放坐标带入 IK。
   */
  recapture(options: { refreshLocalBaseline?: boolean } = {}): boolean {
    const previous = this.captured;
    const previousState = this.state;
    const previousMovement = this.baselineMovementId;
    const active = this.moving || this.settling || (previousState?.speed ?? 0) > 1e-6;
    // fit/chibi 重捕获不能把当前迈步或手势姿态变成 idle 基线：先暂存当前姿态，
    // 复位到上一基线后测量，再还原。只有静止 idle 起步才显式采样当前姿态。
    const preserveBaseline = Boolean(previous) && options.refreshLocalBaseline !== true;
    const currentPose = preserveBaseline && previous
      ? snapshotOwnedPose(previous, ARMS_SWING_OWNERSHIP) : null;
    if (currentPose && previous) resetOwnedBaseline(previous, ARMS_SWING_OWNERSHIP);
    const captured = captureGaitRig(this.vrm);
    if (!captured) {
      if (currentPose) restoreOwnedPose(currentPose);
      return false;
    }
    if (currentPose) restoreOwnedPose(currentPose);
    this.captured = captured;
    this.profile = createGaitProfile(captured.rig);
    this.state = active && previousState ? previousState : createGaitState(captured.rig);
    this.lastSupportBoth = false;
    this.baselineMovementId = active ? previousMovement : null;
    // 只有新捕获的 idle 基线才重新量垂臂手线；行走中 resize 重捕获保留旧中心偏置。
    if (!previous || options.refreshLocalBaseline === true) {
      this.armBias = measureRoamingArmBias(this.vrm, captured.forwardAxis, this.profile?.armSwingRad ?? 0.48);
    }
    return Boolean(this.profile && this.state);
  }

  /** 相机在构造后由取景改为 z=3 等，必须按当前相机重算，不能锁死预取景值。 */
  private currentDipToMeters(): number {
    return deriveRoamingDipToMeters(this.cameraRef, this.hostHeight);
  }

  get ready(): boolean {
    return Boolean(this.captured && this.profile && this.state);
  }

  /** 供真机排查读取只读捕获基准；生产逻辑不依赖它。 */
  get captureDebug(): CapturedGaitRig | null { return this.captured; }

  /** 只读：当前 movementId 是否已按 idle 基线重捕获。 */
  get baselineMovement(): string | null { return this.baselineMovementId; }

  /** 当前帧是否将写腿/脚/髋根（供帧台账 claim；被占时让位不 claim）。 */
  willClaim(motion: PetRoamingMotionState | null, blocked: boolean): boolean {
    if (!this.ready || blocked) return false;
    return Boolean(motion?.moving || (motion?.turning === true && motion.direction !== 0)) || this.moving || this.settling;
  }

  /** 只读：下一帧 applyFrame 是否从静止起步并重捕 idle 基线（供运行时在重捕前写入待机垂臂，避免抓到 REST/T-pose）。 */
  get willCaptureIdleBaseline(): boolean {
    return this.ready && !this.idleBaselineCaptured && !this.moving && !this.settling &&
      !this.yawPivot.active && (this.state?.speed ?? 0) <= 1e-6;
  }

  /** 在 VrmPoseLayer 写完身体后调用；armsAllowed=false 时只写腿，手势/互动继续拥有双臂。 */
  applyFrame(dt: number, motion: PetRoamingMotionState | null, blocked: boolean, armsAllowed = true): boolean {
    this.blocked = blocked;
    if (!this.ready || !this.captured || !this.profile || !this.state) return false;
    if (blocked) {
      // 让位：不 reset 其它层已写的腿（坐姿/剧本会自己写），下一帧从当前状态安全退出。
      // 速度必须归零，否则恢复时会沿用阻塞前速度；清 movementId 让下次起步重捕 idle 手臂基线。
      this.moving = false;
      this.settling = false;
      this.settleMs = 0;
      this.baselineMovementId = null;
      this.yawPivot.reset();
      this.turnBack = false;
      this.turnBackStartMs = 0;
      this.lastYaw = 0;
      if (this.state) this.state = { ...this.state, speed: 0, turnRate: 0 };
      return false;
    }
    const stepDt = Math.min(0.1, Math.max(0, Number.isFinite(dt) ? dt : 0));
    if (motion && (motion.moving || (motion.turning === true && motion.direction !== 0))) {
      const direction: 1 | -1 = motion.direction === 0 ? this.lastDirection : motion.direction;
      this.lastDirection = direction;
      // VRM0 归一化后 forwardAxis 与 VRM1 同为局部 +Z：窗口向右 +π/2、向左 -π/2。
      const targetYaw = direction > 0 ? Math.PI / 2 : -Math.PI / 2;
      const startingFromIdle = !this.moving && !this.settling && !this.yawPivot.active &&
        (this.state?.speed ?? 0) <= 1e-6;
      this.moving = true;
      this.settling = false;
      this.settleMs = 0;
      this.turnBack = false;
      if (startingFromIdle) {
        // 只在首次静止起步捕获 idle 基线；多轮起停复用原基线，避免重复捕获步态下沉量导致鞋子逐渐沉出窗口
        if (!this.idleBaselineCaptured && this.recapture({ refreshLocalBaseline: true })) this.idleBaselineCaptured = true;
        if (this.captured) {
          this.state = createStandingRoamingState(this.captured.rig, 0) ?? this.state;
          this.lastYaw = 0; this.yawPivot.start(0, targetYaw);
        }
      }
      this.baselineMovementId = motion.movementId;
      if (!this.yawPivot.active && Math.abs(this.lastYaw - targetYaw) > 1e-4) this.yawPivot.start(this.lastYaw, targetYaw);
      if (this.yawPivot.active) {
        if (Math.abs(this.yawPivot.target - targetYaw) > 1e-4) this.yawPivot.start(this.lastYaw, targetYaw);
        const pivot = this.yawPivot.advance(stepDt * 1000);
        this.lastYaw = pivot.done ? targetYaw : pivot.yaw;
        const applied = this.applyStandingPivot(pivot.yaw, armsAllowed);
        return applied;
      }
      this.lastYaw = targetYaw;
      const speedWorld = Math.min(this.profile.maxSpeed,
        Math.max(0, motion.actualSpeedDip * this.currentDipToMeters()));
      return this.stepAndApply(stepDt, speedWorld, armsAllowed);
    }
    if (this.moving || this.settling || this.yawPivot.active) {
      this.moving = false; this.settling = true;
      if (this.yawPivot.active) {
        this.yawPivot.reset();
        this.turnBack = Math.abs(this.lastYaw) > 0.01;
        this.turnBackFromYaw = this.lastYaw;
        this.turnBackStartMs = this.settleMs;
      }
      this.settleMs += stepDt * 1000;
      if (!this.turnBack && this.settleMs >= ROAMING_STOP_MAX_MS) {
        this.settling = false; this.settleMs = 0; this.baselineMovementId = null; this.lastYaw = 0;
        return false;
      }
      if (this.turnBack) {
        // 停稳后在 ≤300ms 总预算内把朝向平滑转回待机正面，避免瞬间切回 idle。
        const span = Math.max(1, ROAMING_STOP_MAX_MS - this.turnBackStartMs);
        const yaw = pivotYaw(this.turnBackFromYaw, 0, (this.settleMs - this.turnBackStartMs) / span);
        this.lastYaw = yaw;
        const applied = this.applyStandingPivot(yaw, armsAllowed);
        if (this.settleMs >= ROAMING_STOP_MAX_MS || Math.abs(yaw) < 1e-3) {
          this.turnBack = false; this.settling = false; this.settleMs = 0;
          this.lastYaw = 0; this.baselineMovementId = null;
        }
        return applied;
      }
      const applied = this.stepAndApply(stepDt, 0, armsAllowed);
      if (this.state.speed <= 1e-4 && this.state.speed === 0 && applied && this.lastPoseSupportBoth()) {
        if (Math.abs(this.lastYaw) > 0.01 && this.settleMs < ROAMING_STOP_MAX_MS) {
          this.turnBack = true;
          this.turnBackFromYaw = this.lastYaw;
          this.turnBackStartMs = this.settleMs;
          return applied;
        }
        this.settling = false; this.settleMs = 0; this.baselineMovementId = null; this.lastYaw = 0;
      }
      return applied;
    }
    return false;
  }

  snapshot(): RoamingGaitSnapshot {
    return { ready: this.ready, moving: this.moving, settling: this.settling, direction: this.lastDirection,
      yaw: this.lastYaw, speed: this.state?.speed ?? 0, phase: this.state?.phase ?? null,
      appliedFrames: this.appliedFrames, dipToMeters: this.currentDipToMeters(), blocked: this.blocked };
  }

  dispose(): void {
    this.moving = false; this.settling = false;
    if (this.captured) {
      resetOwnedBaseline(this.captured, ARMS_SWING_OWNERSHIP);
      this.vrm.scene.updateMatrixWorld(true);
    }
  }

  private lastSupportBoth = false;

  private lastPoseSupportBoth(): boolean { return this.lastSupportBoth; }
  private applyStandingPivot(yaw: number, armsAllowed: boolean): boolean {
    if (!this.captured || !this.profile) return false;
    const ownership = armsAllowed ? ARMS_SWING_OWNERSHIP : LEGS_ONLY_OWNERSHIP;
    const pivot = applyStandingPivotPose(this.captured, this.vrm.scene, this.profile, yaw, this.armBias, ownership);
    if (!pivot) return false;
    this.state = pivot.state;
    this.lastSupportBoth = true;
    if (pivot.applied) this.appliedFrames += 1;
    return pivot.applied;
  }

  private stepAndApply(dt: number, targetSpeed: number, armsAllowed: boolean): boolean {
    if (!this.captured || !this.profile || !this.state) return false;
    const seeded: GaitState = { ...this.state, yaw: this.lastYaw };
    const profile = resolveRoamingGaitProfile(this.profile, this.captured.rig, targetSpeed);
    const next = stepGaitState(seeded, { speed: targetSpeed, turnRate: 0 }, dt, this.captured.rig, profile);
    if (!next) return false;
    this.state = next.state;
    this.lastSupportBoth = Boolean(next.pose.support.left.stance && next.pose.support.right.stance);
    const ownership = armsAllowed ? ARMS_SWING_OWNERSHIP : LEGS_ONLY_OWNERSHIP;
    const pose = shapeRoamingGaitPose({
      pose: next.pose, state: next.state, rig: this.captured.rig,
      profile, armBias: this.armBias,
    });
    const applied = applyGaitPose(this.captured, this.vrm.scene, pose, ownership);
    if (applied.errors === 0) this.appliedFrames += 1;
    return applied.errors === 0;
  }
}
