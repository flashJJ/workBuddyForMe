import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type { NormalizedBoneRef } from '../../../pose/bones';
import { applyTwoBoneIk } from '../../../animation/adapters/vrm-ik';
import type { SeatBoneMetrics } from './vrm-seat-metrics';

const ARMS = [
  { upper: 'leftUpperArm', lower: 'leftLowerArm', end: 'leftHand', key: 'left', side: 1 },
  { upper: 'rightUpperArm', lower: 'rightLowerArm', end: 'rightHand', key: 'right', side: -1 },
] as const;

/**
 * 座椅手臂：双腕 IK 把双手放到大腿中段上方。
 * 目标由髋—膝几何推出，随体型和座高自适应；pole 放在肩外下后方，让肘自然外撑。
 */
export class ChairArmSolver {
  private readonly target = new THREE.Vector3();
  private readonly shoulder = new THREE.Vector3();
  private readonly pole = new THREE.Vector3();
  private readonly offset = new THREE.Vector3();
  private readonly hand = new THREE.Vector3();
  private readonly inv = new THREE.Matrix4();

  constructor(
    private readonly vrm: VRM,
    private readonly bones: Map<string, NormalizedBoneRef>,
  ) {}

  apply(metrics: SeatBoneMetrics | null, weight: number): void {
    if (!metrics) return;
    const hip = metrics.unrootedHips;
    this.inv.copy(this.vrm.scene.matrixWorld).invert();
    const leftHand = this.bones.get('leftHand');
    const rightHand = this.bones.get('rightHand');
    if (!leftHand || !rightHand) return;
    leftHand.node.getWorldPosition(this.hand).applyMatrix4(this.inv);
    const leftX = this.hand.x;
    rightHand.node.getWorldPosition(this.hand).applyMatrix4(this.inv);
    // 用左右手相对位置分侧，避免当前手位置反馈导致双手都选同一侧膝。
    const leftSide = leftX >= this.hand.x ? 1 : -1;
    const kneePlus = metrics.knees.left.x >= metrics.knees.right.x ? metrics.knees.left : metrics.knees.right;
    const kneeMinus = kneePlus === metrics.knees.left ? metrics.knees.right : metrics.knees.left;
    for (const arm of ARMS) {
      const upper = this.bones.get(arm.upper);
      if (!upper) continue;
      const side = arm.key === 'left' ? leftSide : -leftSide;
      const knee = side === 1 ? kneePlus : kneeMinus;
      // 大腿中段、略抬离大腿表面；z 偏移沿髋→膝前向，避免在镜像模型上反向。
      const t = 0.32;
      const dirZ = knee.z >= hip.z ? 1 : -1;
      this.target.set(
        hip.x + (knee.x - hip.x) * t + side * 0.035,
        hip.y + (knee.y - hip.y) * t + 0.025,
        hip.z + (knee.z - hip.z) * t + dirZ * 0.03,
      ).applyMatrix4(this.vrm.scene.matrixWorld);
      upper.node.getWorldPosition(this.shoulder);
      this.offset.set(side * 0.12, -0.2, -0.12).transformDirection(this.vrm.scene.matrixWorld);
      this.pole.copy(this.shoulder).add(this.offset);
      applyTwoBoneIk(this.bones, {
        upper: arm.upper,
        lower: arm.lower,
        end: arm.end,
        target: this.target,
        pole: this.pole,
        weight,
        relax: 0,
      });
    }
  }
}
