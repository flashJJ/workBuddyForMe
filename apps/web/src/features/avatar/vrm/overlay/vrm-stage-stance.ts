import * as THREE from 'three';
import type { NormalizedBoneRef } from '../../pose/bones';

/** 上腿沿 Z 轴外旋约 5°：让舞台三席的双脚自然分开，避免鞋子重叠 */
const STAGE_STANCE_AXIS = new THREE.Vector3(0, 0, 1);
const STAGE_STANCE_LEFT = new THREE.Quaternion().setFromAxisAngle(STAGE_STANCE_AXIS, -0.09);
const STAGE_STANCE_RIGHT = new THREE.Quaternion().setFromAxisAngle(STAGE_STANCE_AXIS, 0.09);
const LEG_NAMES = ['leftUpperLeg', 'rightUpperLeg'] as const;

/** 舞台固定站姿；腿轨已在舞台待机里剔除，不会被动画覆盖 */
export class VrmStageStance {
  private on = false;
  /** 上一帧是否写过腿：关闭时只复位一次，避免每帧覆盖其他层的腿姿 */
  private applied = false;

  setEnabled(on: boolean): void {
    this.on = on;
  }

  /**
   * @param claimed v6.11：本帧行为轨道已接管腿部时让位（不写、也不复位——
   *   行为刚写过的腿姿不能被站姿还原）；行为结束后下一帧自动恢复。
   */
  apply(bones: Map<string, NormalizedBoneRef>, claimed = false): void {
    if (claimed) {
      this.applied = false;
      return;
    }
    if (!this.on) {
      if (!this.applied) return;
      // v6.3：舞台待机不写腿，关闭后必须把上次外旋还原，否则腿会一直撇着
      this.applied = false;
      for (const name of LEG_NAMES) {
        const ref = bones.get(name);
        if (ref) ref.node.quaternion.copy(ref.baseQuat);
      }
      return;
    }
    const left = bones.get('leftUpperLeg');
    const right = bones.get('rightUpperLeg');
    if (left) left.node.quaternion.copy(left.baseQuat).multiply(STAGE_STANCE_LEFT);
    if (right) right.node.quaternion.copy(right.baseQuat).multiply(STAGE_STANCE_RIGHT);
    this.applied = Boolean(left || right);
  }
}
