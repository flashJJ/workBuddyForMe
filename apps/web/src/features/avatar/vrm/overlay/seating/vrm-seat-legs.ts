import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { NormalizedBoneRef } from '../../../pose/bones';
import type {
  ChairPlacement, SeatAnchor, SeatPlacement, SeatRig, SeatVec3,
} from '../../../animation/seating';
import { applyTwoBoneIk } from '../../../animation/adapters/vrm-ik';
import type { SeatBoneMetrics, SeatLegRestSet } from './vrm-seat-metrics';

export interface SeatLegIkArgs {
  vrm: VRM;
  bones: Map<string, NormalizedBoneRef>;
  anchor: SeatAnchor;
  rig: SeatRig;
  placement: SeatPlacement;
  hipsLocal: SeatVec3;
  weight: number;
  legRest?: SeatLegRestSet | null;
}

/**
 * v7.11 Task 4：非座椅（sill/desk）腿部两骨 IK。
 * sill 用硬 IK + 髋前方极点，保证大腿水平前伸、小腿垂直向下、双膝并拢；
 * 目标由 computeSeatPlacement 的坐姿几何给出，不再依赖上一帧 raw 脚踝位置。
 */
export function applySeatLegIk(args: SeatLegIkArgs): void {
  const forwardZ = args.rig.forwardZ ?? 1;
  const thigh = args.rig.thighLengthM ?? args.rig.legLengthM * 0.5;
  const target = new THREE.Vector3();
  const pole = new THREE.Vector3();
  for (const leg of LEGS) {
    const local = args.placement.feet[leg.key];
    target.set(local.x, local.y, local.z).applyMatrix4(args.vrm.scene.matrixWorld);
    let poleVec: { x: number; y: number; z: number } | undefined;
    if (args.anchor.mode === 'sill') {
      // 极点与髋关节同高并水平前移：膝盖折向前方，形成「大腿水平、小腿垂直」坐姿
      const hipJointY = args.rig.hipJointLocalY ?? args.rig.hipLocalY;
      pole.set(local.x, hipJointY, args.hipsLocal.z + forwardZ * thigh)
        .applyMatrix4(args.vrm.scene.matrixWorld);
      poleVec = { x: pole.x, y: pole.y, z: pole.z };
    }
    applyTwoBoneIk(args.bones, {
      upper: leg.upper,
      lower: leg.lower,
      end: leg.end,
      target: { x: target.x, y: target.y, z: target.z },
      ...(poleVec ? { pole: poleVec } : {}),
      weight: args.weight,
      relax: args.anchor.mode === 'sill' ? 0 : 0.4,
    });
    if (args.anchor.mode === 'sill') {
      // 消除小腿绕骨轴扭转（IK 最短弧可能带滚转，导致脚掌反向/踝部蒙皮塌陷）：
      // 以站立小腿方向为基准做最小摆动，把小腿世界朝向拉回无扭转解，再让脚掌回绑定局部朝向。
      const foot = args.bones.get(leg.end);
      const lower = args.bones.get(leg.lower);
      const rest = args.legRest?.[leg.key];
      if (foot && lower && rest) {
        lower.node.updateWorldMatrix(true, false);
        foot.node.updateWorldMatrix(true, false);
        const kneePos = new THREE.Vector3();
        const anklePos = new THREE.Vector3();
        lower.node.getWorldPosition(kneePos);
        foot.node.getWorldPosition(anklePos);
        const curDir = anklePos.sub(kneePos).normalize();
        const sceneQ = new THREE.Quaternion();
        args.vrm.scene.getWorldQuaternion(sceneQ);
        const restDir = rest.lowerDir.clone().applyQuaternion(sceneQ);
        if (curDir.lengthSq() > 0.5 && restDir.lengthSq() > 0.5) {
          const swing = new THREE.Quaternion().setFromUnitVectors(restDir, curDir);
          const restWorld = new THREE.Quaternion().copy(sceneQ).multiply(rest.lowerQuat);
          const desired = swing.multiply(restWorld);
          const parent = lower.node.parent;
          if (parent) {
            parent.updateWorldMatrix(true, false);
            const parentQ = new THREE.Quaternion();
            parent.getWorldQuaternion(parentQ);
            lower.node.quaternion.copy(parentQ.invert().multiply(desired));
            lower.node.updateWorldMatrix(false, true);
          }
        }
      }
      if (foot) foot.node.quaternion.copy(foot.baseQuat);
    }
  }
}

const LEGS = [
  { upper: 'leftUpperLeg', lower: 'leftLowerLeg', end: 'leftFoot', key: 'left' },
  { upper: 'rightUpperLeg', lower: 'rightLowerLeg', end: 'rightFoot', key: 'right' },
] as const;

/** 真实椅子腿部 IK：地板不随 root 下沉，极点也必须从局部转世界。 */
export class ChairLegSolver {
  private readonly target = new THREE.Vector3();
  private readonly pole = new THREE.Vector3();
  private readonly forward = new THREE.Vector3();

  constructor(
    private readonly vrm: VRM,
    private readonly bones: Map<string, NormalizedBoneRef>,
  ) {}

  apply(
    placement: ChairPlacement,
    metrics: SeatBoneMetrics | null,
    weight: number,
    forwardZ: 1 | -1,
  ): void {
    for (const leg of LEGS) {
      const local: SeatVec3 = placement.feet[leg.key];
      // placement 已含 root 下沉补偿：目标在当前 scene 矩阵下即可落到站立踝高。
      this.target.set(local.x, local.y, local.z).applyMatrix4(this.vrm.scene.matrixWorld);
      const knee = metrics?.knees[leg.key];
      if (knee) {
        this.pole.set(knee.x, knee.y, knee.z).applyMatrix4(this.vrm.scene.matrixWorld);
        this.forward.set(0, 0, forwardZ).transformDirection(this.vrm.scene.matrixWorld);
        this.pole.addScaledVector(this.forward, 0.25);
      }
      applyTwoBoneIk(this.bones, {
        upper: leg.upper,
        lower: leg.lower,
        end: leg.end,
        target: this.target,
        pole: knee ? this.pole : undefined,
        weight,
        relax: 0,
      });
    }
  }
}
