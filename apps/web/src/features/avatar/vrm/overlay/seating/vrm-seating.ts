import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { NormalizedBoneRef } from '../../../pose/bones';
import type { VrmAnimationRuntime } from '../../../animation/adapters/vrm';
import { applyTwoBoneIk } from '../../../animation/adapters/vrm-ik';
import { VrmSeatProp } from '../vrm-seat-prop';
import { SeatMetricsReader, type SeatBoneMetrics } from './vrm-seat-metrics';
import { ChairLegSolver } from './vrm-seat-legs';
import { ChairArmSolver } from './vrm-seat-arms';
import { VrmEdgeLean } from './vrm-edge-lean';
import {
  computeSeatPlacement,
  computeChairPlacement,
  validateSeatTarget,
  canSitOnWindowEdge,
  type ChairSeatRig,
  type SeatAnchor,
  type SeatMode,
  type SeatPlacement,
  type SeatRig,
  type SeatTarget,
  type SeatVec3,
  type WindowEdgeSeatPose,
} from '../../../animation/seating';

const POSE_BY_MODE: Readonly<Record<SeatMode, string>> = {
  sill: 'pose.sit-sill',
  desk: 'pose.sit-desk',
};
const BLEND_S = 0.35;
/** 软 IK：越高越保留坐姿原形；下沉变深后要更硬，腿才会真的折起来 */
const IK_RELAX: Readonly<Record<SeatMode, number>> = { sill: 0.5, desk: 0.4 };
const LEGS = [
  { upper: 'leftUpperLeg', lower: 'leftLowerLeg', end: 'leftFoot', key: 'left' },
  { upper: 'rightUpperLeg', lower: 'rightLowerLeg', end: 'rightFoot', key: 'right' },
] as const;
/** v6.3：坐姿写过的腿骨；淡出到 0 后要交还绑定姿态（舞台待机不写腿） */
const LEG_BONE_NAMES = [
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
] as const;

/**
 * 坐窗沿 / 坐桌沿：高度锚点 + 腿部端点 IK。
 *
 * 每帧顺序：叠加坐姿 → 量当前髋/踝（场景局部）→ 算下沉与落脚点 → root 下沉 → 两骨 IK。
 * 只写腿与 root，手臂由坐姿本身决定。
 */
export class VrmSeating {
  private anchor: SeatAnchor | null = null;
  private lastAnchor: SeatAnchor | null = null;
  private chairTarget: SeatTarget | null = null;
  private lastChairTarget: SeatTarget | null = null;
  private chairReasons: string[] = [];
  private lastChairPlacement: { rootDropM: number; hipY: number; feet: { left: SeatVec3; right: SeatVec3 } } | null = null;
  private lastMetrics: SeatBoneMetrics | null = null;
  private readonly metrics: SeatMetricsReader;
  private readonly chairLegs: ChairLegSolver;
  private readonly chairArms: ChairArmSolver;
  private weight = 0;
  private dropM = 0;
  private elapsed = 0;
  /** 本段坐姿是否写过腿：淡出结束时复位一次，避免腿停在半坐姿 */
  private legsDirty = false;
  private rig: SeatRig | null;
  private chairRig: ChairSeatRig | null;
  private readonly prop: VrmSeatProp;
  private readonly edgeLean: VrmEdgeLean;
  private windowSeatActive = false;
  private readonly inv = new THREE.Matrix4();
  private readonly hipsLocal = new THREE.Vector3();
  private readonly world = new THREE.Vector3();
  private readonly ikTarget = new THREE.Vector3();


  /** 背向单位向量（模型局部），用于把坐垫推到身体后方 */
  private readonly back = { x: 0, z: 0 };

  constructor(
    private readonly vrm: VRM,
    private readonly bones: Map<string, NormalizedBoneRef>,
    private readonly anim: VrmAnimationRuntime,
  ) {
    this.metrics = new SeatMetricsReader(vrm);
    this.chairLegs = new ChairLegSolver(vrm, bones);
    this.chairArms = new ChairArmSolver(vrm, bones);
    this.chairRig = this.metrics.captureRig();
    this.rig = this.chairRig;
    this.prop = new VrmSeatProp(vrm);
    this.edgeLean = new VrmEdgeLean(vrm, bones, () => this.chairRig);
  }

  setAnchor(anchor: SeatAnchor | null): void {
    this.anchor = anchor;
    if (!anchor) this.chairTarget = null; // 保留 lastChairTarget，让旧 setSeat(null) 也能淡出起身
    if (anchor) {
      this.lastAnchor = anchor;
      this.chairTarget = null;
      this.lastChairTarget = null;
      this.windowSeatActive = false; this.edgeLean.releaseImmediate();
    }
  }

  /** v7.11 Task 4：窗口边缘锚点（顶框→sill 坐姿；左右→受控侧靠）；缺腿骨或非坐/靠状态回退站立。 */
  setWindowEdgeAnchor(pose: WindowEdgeSeatPose | null): void {
    const canSit = canSitOnWindowEdge(this.rig) && LEGS.every((leg) => this.bones.has(leg.upper) && this.bones.has(leg.lower) && this.bones.has(leg.end));
    if (pose?.kind === 'sit' && canSit) { this.edgeLean.releaseImmediate(); this.setAnchor(pose.anchor); this.windowSeatActive = true; return; }
    if (this.windowSeatActive) { this.windowSeatActive = false; this.setAnchor(null); }
    this.edgeLean.setTarget(pose?.kind === 'lean' ? pose.lean : null);
  }

  /** 真实椅子目标；与旧 sill/desk 互斥。返回预检失败原因。 */
  setTarget(target: SeatTarget | null): string | null {
    if (target && this.chairRig) {
      const invalid = validateSeatTarget(target, this.chairRig);
      if (invalid) {
        this.chairReasons = [invalid];
        return invalid;
      }
    } else if (target) return 'rig-unavailable';
    this.chairTarget = target;
    if (target) {
      this.lastChairTarget = target;
      this.anchor = null;
      this.lastAnchor = null;
      this.windowSeatActive = false; this.edgeLean.releaseImmediate();
    }
    return null;
  }

  get debug(): Record<string, unknown> {
    // 外部探针在 render 后读取：这里必须重新量最终骨架，不能返回 IK 前快照。
    const bones = this.chairTarget || this.lastChairTarget ? this.metrics.read() : this.lastMetrics;
    return {
      mode: this.chairTarget?.mode ?? this.anchor?.mode ?? (this.lastChairTarget ? 'chair-fade' : null),
      weight: +this.weight.toFixed(3), dropM: +this.dropM.toFixed(4),
      target: this.chairTarget ?? this.lastChairTarget,
      reasons: this.chairReasons,
      placement: this.lastChairPlacement,
      rig: this.chairRig,
      bones, lean: this.edgeLean.debug, windowSeat: this.windowSeatActive,
    };
  }

  get active(): boolean {
    // 淡出期间仍需让待机重心/垂臂让位，直到权重归零
    return this.anchor !== null || this.chairTarget !== null || this.weight > 0 || this.edgeLean.active;
  }

  /** 当前下沉量（米），由姿态层叠加到场景 Y 上；不在 anim.root 上做增量，避免逐帧累积 */
  get depth(): number { return this.dropM; } get edgeLeanActive(): boolean { return this.edgeLean.active; }

  update(dt: number): void {
    const goal = this.anchor || this.chairTarget ? 1 : 0;
    const step = Math.max(0, dt) / BLEND_S;
    // 朝 goal 逼近并钳制：goal===weight===1 时必须保持 1，不能误入淡出分支。
    this.weight = goal > this.weight
      ? Math.min(goal, this.weight + step)
      : Math.max(goal, this.weight - step);
    const anchor = this.anchor ?? this.lastAnchor;
    const chair = this.chairTarget ?? this.lastChairTarget;
    if (!anchor && !chair) {
      this.weight = 0; this.dropM = 0; this.lastChairPlacement = null; this.prop.hide();
      this.edgeLean.update(dt);
      if (!this.edgeLean.active) { this.lastAnchor = null; this.lastChairTarget = null; this.restoreLegs(); }
      return;
    }
    if (this.weight <= 0) {
      this.dropM = 0;
      this.prop.hide();
      this.lastAnchor = null;
      this.lastChairTarget = null;
      this.lastChairPlacement = null;
      this.restoreLegs();
      return;
    }
    this.elapsed += dt;
    const poseId = chair ? 'pose.sit-desk' : POSE_BY_MODE[anchor!.mode];
    // additive=false：每帧从绑定姿态重算，避免腿部在没有 clip 驱动时逐帧累加
    this.anim.applyPose(poseId, this.weight, this.elapsed, false);
    // 坐姿只写了手臂偏移，这里补上自然垂臂，避免停在 T-pose 高度；真实椅子由手臂 IK 接管
    if (!chair) this.anim.applyPose('pose.arms-hang', this.weight, this.elapsed);
    this.legsDirty = true;
    if (!this.rig || !this.chairRig) {
      this.dropM = 0;
      this.chairReasons = ['rig-unavailable'];
      this.prop.hide();
      return;
    }
    this.measureHips();
    const rootScaleY = Math.max(1e-6, this.vrm.scene.scale.y);
    const chairMetrics = chair ? this.metrics.read() : null;
    this.lastMetrics = chairMetrics;
    const chairPlacement = chair && chairMetrics
      ? computeChairPlacement(chair, this.chairRig, chairMetrics.unrootedHips, chairMetrics.ankles)
      : null;
    const placement = chairPlacement ?? this.measure(anchor!, this.rig);
    this.dropM = placement.rootDropM * this.weight * (chair ? rootScaleY : 1);
    if (chairPlacement) {
      this.chairReasons = chairPlacement.reasons;
      this.lastChairPlacement = chairPlacement;
      this.prop.hide();
    } else {
      this.chairReasons = [];
      this.lastChairPlacement = null;
      // 坐垫与下沉共用同一套髋部测量；背向由「髋 → 脚」方位反推，不依赖模型朝向约定
      const dx = (placement.feet.left.x + placement.feet.right.x) / 2 - this.hipsLocal.x;
      const dz = (placement.feet.left.z + placement.feet.right.z) / 2 - this.hipsLocal.z;
      const len = Math.hypot(dx, dz);
      this.back.x = len > 1e-4 ? -dx / len : 0;
      this.back.z = len > 1e-4 ? -dz / len : 0;
      this.prop.update(this.rig, anchor!.mode, this.weight, this.hipsLocal, this.back);
    }
    if (chairPlacement) {
      this.chairArms.apply(chairMetrics, this.weight);
      this.chairLegs.apply(
        chairPlacement, chairMetrics, this.weight, this.chairRig.forwardZ ?? 1,
      );
      return;
    }
    for (const leg of LEGS) {
      const local = placement.feet[leg.key];
      this.ikTarget.set(local.x, local.y, local.z)
        .applyMatrix4(this.vrm.scene.matrixWorld);
      applyTwoBoneIk(this.bones, {
        upper: leg.upper,
        lower: leg.lower,
        end: leg.end,
        target: { x: this.ikTarget.x, y: this.ikTarget.y, z: this.ikTarget.z },
        weight: this.weight,
        relax: IK_RELAX[anchor!.mode],
      });
    }
  }

  private measureHips(): { hips: SeatVec3; ankles: { left: SeatVec3; right: SeatVec3 } } {
    this.vrm.scene.updateMatrixWorld(true);
    this.inv.copy(this.vrm.scene.matrixWorld).invert();
    const hips = this.nodeOf('hips');
    if (hips) hips.getWorldPosition(this.hipsLocal).applyMatrix4(this.inv);
    return {
      hips: { x: this.hipsLocal.x, y: this.hipsLocal.y, z: this.hipsLocal.z },
      ankles: { left: this.readLocal('leftFoot'), right: this.readLocal('rightFoot') },
    };
  }

  /** 每帧量一次：髋/踝的世界坐标换成场景局部，再交给纯函数算目标 */
  private measure(anchor: SeatAnchor, rig: SeatRig): SeatPlacement {
    this.vrm.scene.updateMatrixWorld(true);
    this.inv.copy(this.vrm.scene.matrixWorld).invert();
    const hips = this.nodeOf('hips');
    if (hips) hips.getWorldPosition(this.hipsLocal).applyMatrix4(this.inv);
    const hipsVec: SeatVec3 = { x: this.hipsLocal.x, y: this.hipsLocal.y, z: this.hipsLocal.z };
    return computeSeatPlacement(anchor, rig, hipsVec, {
      left: this.readLocal('leftFoot'),
      right: this.readLocal('rightFoot'),
    });
  }

  private readLocal(name: string): SeatVec3 {
    const node = this.nodeOf(name);
    if (!node) return { x: 0, y: 0, z: 0 };
    node.getWorldPosition(this.world).applyMatrix4(this.inv);
    return { x: this.world.x, y: this.world.y, z: this.world.z };
  }

  /** hips 不在 normalized 骨骼名单里，需要优先从 humanoid 直接取 */
  private nodeOf(name: string): THREE.Object3D | null {
    // 原始骨骼才是实际蒙皮骨架（Q 版缩放写在这里），测量优先用它；
    // normalized 骨骼仍是姿态写入端，缺原始骨骼时回退。
    return (
      this.vrm.humanoid?.getRawBoneNode(name as never) ??
      this.vrm.humanoid?.getNormalizedBoneNode(name as never) ??
      this.bones.get(name)?.node ??
      null
    );
  }

  /** Q 版等骨骼缩放后重测坐姿尺寸（腿长/髋高已变，坐面与下沉必须重算） */
  refreshRig(): void {
    this.chairRig = this.metrics.captureRig();
    this.rig = this.chairRig;
  }

  /** v6.3：把坐姿/IK 写过的腿骨还原到绑定姿态；只做一次 */
  private restoreLegs(): void {
    if (!this.legsDirty) return;
    this.legsDirty = false;
    for (const name of LEG_BONE_NAMES) {
      const ref = this.bones.get(name);
      if (ref) ref.node.quaternion.copy(ref.baseQuat);
    }
  }

}
