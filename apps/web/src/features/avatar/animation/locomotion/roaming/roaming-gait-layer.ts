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
  computeRoamingArmBias, createStandingRoamingState, resolveRoamingGaitProfile,
  ROAMING_ARM_SWING_SCALE, shapeRoamingGaitPose,
  type RoamingArmBias, type RoamingArmEndpoints,
} from './roaming-gait-shape';

export { ROAMING_ARM_SWING_SCALE };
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
      this.armBias = this.measureArmBias(captured.forwardAxis);
    }
    return Boolean(this.profile && this.state);
  }

  private measureArmBias(forward: { x: number; y: number; z: number }): RoamingArmBias {
    const point = (name: string): { x: number; y: number; z: number } | null => {
      const node = this.vrm.humanoid?.getNormalizedBoneNode?.(name as never);
      if (!node) return null;
      node.updateWorldMatrix(true, false);
      const e = node.matrixWorld.elements;
      return { x: e[12]!, y: e[13]!, z: e[14]! };
    };
    const arm = (side: 'left' | 'right'): RoamingArmEndpoints | null => {
      const shoulder = point(`${side}UpperArm`);
      const hand = point(`${side}Hand`);
      return shoulder && hand ? { shoulder, hand } : null;
    };
    return computeRoamingArmBias(
      forward,
      { left: arm('left'), right: arm('right') },
      this.profile?.armSwingRad ?? 0.48,
    );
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
    return Boolean(motion?.moving) || this.moving || this.settling;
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
      if (this.state) this.state = { ...this.state, speed: 0, turnRate: 0 };
      return false;
    }
    const stepDt = Math.min(0.1, Math.max(0, Number.isFinite(dt) ? dt : 0));
    if (motion?.moving) {
      const direction: 1 | -1 = motion.direction === 0 ? this.lastDirection : motion.direction;
      this.lastDirection = direction;
      // VRM0 已由 VRMUtils.rotateVRM0 旋转归一化，captured.forwardAxis 与
      // VRM1 同为局部 +Z；窗口向右（世界 +X）对应 +π/2，向左 -π/2。
      this.lastYaw = direction > 0 ? Math.PI / 2 : -Math.PI / 2;
      // 仅从静止 idle 起步时刷新 local 基线（此时 idle 手臂已写入，不是首帧前
      // T/A-pose）。连续行走中换 movementId 不能把当前迈步姿态误捕成腿部基线。
      if (this.baselineMovementId !== motion.movementId) {
        const startingFromIdle = !this.moving && !this.settling && (this.state?.speed ?? 0) <= 1e-6;
        if (startingFromIdle && this.recapture({ refreshLocalBaseline: true }) && this.captured) {
          // 起走回到双脚站立位并按新朝向写落点；不能沿用上一段遗留的相位/根位移。
          this.state = createStandingRoamingState(this.captured.rig, this.lastYaw) ?? this.state;
        }
        this.baselineMovementId = motion.movementId;
      }
      const speedWorld = Math.min(this.profile.maxSpeed,
        Math.max(0, motion.actualSpeedDip * this.currentDipToMeters()));
      this.moving = true;
      this.settling = false;
      this.settleMs = 0;
      return this.stepAndApply(stepDt, speedWorld, armsAllowed);
    }
    if (this.moving || this.settling) {
      this.moving = false;
      this.settling = true;
      this.settleMs += stepDt * 1000;
      if (this.settleMs >= ROAMING_STOP_MAX_MS) {
        this.settling = false;
        this.settleMs = 0;
        this.baselineMovementId = null;
        return false;
      }
      const applied = this.stepAndApply(stepDt, 0, armsAllowed);
      if (this.state.speed <= 1e-4 && this.state.speed === 0) {
        // 姿态已到双支撑 / speed=0：本帧写完，下一帧交还待机（≤300ms）
        const settled = applied && this.lastPoseSupportBoth();
        // 停稳释放后清 movementId：下次起走（含同 movementId 转向）按新朝向重建站立态与手臂基线。
        if (settled) { this.settling = false; this.settleMs = 0; this.baselineMovementId = null; }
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
      dipToMeters: this.currentDipToMeters(), blocked: this.blocked,
    };
  }

  dispose(): void {
    this.moving = false;
    this.settling = false;
    if (this.captured) {
      resetOwnedBaseline(this.captured, ARMS_SWING_OWNERSHIP);
      this.vrm.scene.updateMatrixWorld(true);
    }
  }

  private lastSupportBoth = false;

  private lastPoseSupportBoth(): boolean {
    return this.lastSupportBoth;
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
