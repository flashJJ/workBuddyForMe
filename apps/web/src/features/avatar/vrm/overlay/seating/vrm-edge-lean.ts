import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { NormalizedBoneRef } from '../../../pose/bones';
import {
  EDGE_LEAN_FADE_S,
  EDGE_LEAN_MASK,
  computeEdgeLeanPlacement,
  type EdgeLeanPlacement,
  type EdgeLeanRig,
  type EdgeLeanTarget,
} from '../../../animation/seating';

const REQUIRED_BONES = [
  'spine',
  'leftUpperLeg', 'leftLowerLeg', 'leftFoot',
  'rightUpperLeg', 'rightLowerLeg', 'rightFoot',
] as const;

/**
 * v7.11 Task 4：受控侧靠（窗口左/右边缘）。
 * - 仅写 normalized spine 的局部 Z 侧倾，权重 350ms 淡入/淡出，脱附后写过的骨骼只恢复一次；
 * - 不写 root：root 仍由 VrmPoseLayer 唯一入口叠加（lean 不产生 rootDepth）；
 * - 缺脊柱/腿骨、rig 不可用、可达超限一律回退站立（fallback 记录原因，不强行拉伸）。
 */
export class VrmEdgeLean {
  private target: EdgeLeanTarget | null = null;
  private lastTarget: EdgeLeanTarget | null = null;
  private weight = 0;
  private dirty = false;
  private fallback: string | null = null;
  private placement: EdgeLeanPlacement | null = null;
  private readonly axisZ = new THREE.Vector3(0, 0, 1);
  private readonly axisX = new THREE.Vector3();
  private readonly quat = new THREE.Quaternion();

  constructor(
    private readonly vrm: VRM,
    private readonly bones: Map<string, NormalizedBoneRef>,
    private readonly getRig: () => EdgeLeanRig | null,
  ) {}

  get active(): boolean { return this.target !== null || this.weight > 0; }

  get debug(): Record<string, unknown> {
    return {
      active: this.active, weight: Number(this.weight.toFixed(3)), target: this.target,
      fallback: this.fallback, placement: this.placement, mask: EDGE_LEAN_MASK,
    };
  }

  setTarget(target: EdgeLeanTarget | null): void {
    this.target = target;
    this.fallback = null;
    if (target) this.lastTarget = target;
  }

  /** 立即交还骨骼（坐姿接管/切换时避免与坐姿 IK 同帧争用） */
  releaseImmediate(): void {
    this.target = null;
    this.lastTarget = null;
    this.weight = 0;
    this.placement = null;
    this.fallback = null;
    this.restore();
  }

  update(dt: number): void {
    const target = this.target ?? this.lastTarget;
    const goal = this.target ? 1 : 0;
    const step = Math.max(0, Number.isFinite(dt) ? dt : 0) / EDGE_LEAN_FADE_S;
    this.weight = goal > this.weight
      ? Math.min(goal, this.weight + step)
      : Math.max(goal, this.weight - step);
    if (!target || this.weight <= 0) {
      if (this.weight <= 0) {
        this.lastTarget = null;
        this.placement = null;
        this.restore();
      }
      return;
    }
    if (REQUIRED_BONES.some((name) => !this.bones.has(name))) {
      this.fallbackStanding('missing-bones');
      return;
    }
    const rig = this.getRig();
    const placement = computeEdgeLeanPlacement(target, rig, this.weight, this.rightSign());
    this.placement = placement;
    if (placement.fallback) {
      this.fallbackStanding(placement.fallback);
      return;
    }
    this.fallback = null;
    const spine = this.bones.get('spine')!;
    spine.node.quaternion.copy(spine.baseQuat);
    this.quat.setFromAxisAngle(this.axisZ, placement.spineRollRad);
    spine.node.quaternion.multiply(this.quat);
    this.dirty = true;
  }

  private fallbackStanding(reason: string): void {
    this.fallback = reason;
    this.target = null;
    this.lastTarget = null;
    this.weight = 0;
    this.restore();
  }

  private restore(): void {
    if (!this.dirty) return;
    this.dirty = false;
    const spine = this.bones.get('spine');
    if (spine) spine.node.quaternion.copy(spine.baseQuat);
  }

  /** 模型局部 +X 在世界 x 轴上的方向（VRM0 rotateVRM0 π 后为 -1）；用于把屏幕左右换算为局部侧 */
  private rightSign(): 1 | -1 {
    this.vrm.scene.updateWorldMatrix?.(true, false);
    this.axisX.set(1, 0, 0).transformDirection(this.vrm.scene.matrixWorld);
    return this.axisX.x < -1e-4 ? -1 : 1;
  }
}
