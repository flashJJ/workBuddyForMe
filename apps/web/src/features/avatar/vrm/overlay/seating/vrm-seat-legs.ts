import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { NormalizedBoneRef } from '../../../pose/bones';
import type { ChairPlacement, SeatVec3 } from '../../../animation/seating';
import { applyTwoBoneIk } from '../../../animation/adapters/vrm-ik';
import type { SeatBoneMetrics } from './vrm-seat-metrics';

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
