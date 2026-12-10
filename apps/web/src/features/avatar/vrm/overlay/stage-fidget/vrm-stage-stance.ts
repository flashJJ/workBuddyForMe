import * as THREE from 'three';
import type { NormalizedBoneRef } from '../../../pose/bones';

const STAGE_STANCE_AXIS = new THREE.Vector3(0, 0, 1);
const STAGE_STANCE_LEFT = new THREE.Quaternion().setFromAxisAngle(STAGE_STANCE_AXIS, -0.09);
const STAGE_STANCE_RIGHT = new THREE.Quaternion().setFromAxisAngle(STAGE_STANCE_AXIS, 0.09);
const LEG_NAMES = ['leftUpperLeg', 'rightUpperLeg'] as const;
const SPINE_NAME = 'spine';
const WEIGHT_AXIS = new THREE.Vector3(0, 0, 1);

/** 舞台固定站姿：只轻微外旋大腿；脚/踝不写，保证脚掌始终贴地。 */
export class VrmStageStance {
  private on = false;
  private applied = false;
  private spineApplied = false;
  private fidget: { side: 'left' | 'right'; weight: number } | null = null;

  setEnabled(on: boolean): void {
    this.on = on;
    if (!on) this.fidget = null;
  }

  setFidget(fidget: { side: 'left' | 'right'; weight: number } | null): void {
    this.fidget = fidget && fidget.weight > 0 ? fidget : null;
  }

  apply(bones: Map<string, NormalizedBoneRef>, claimed = false): void {
    if (claimed) { this.applied = false; this.fidget = null; return; }
    if (!this.on) {
      if (!this.applied && !this.spineApplied) return;
      this.applied = false; this.spineApplied = false;
      for (const name of [...LEG_NAMES, SPINE_NAME]) {
        const ref = bones.get(name);
        if (ref) ref.node.quaternion.copy(ref.baseQuat);
      }
      return;
    }
    const left = bones.get('leftUpperLeg');
    const right = bones.get('rightUpperLeg');
    if (left) left.node.quaternion.copy(left.baseQuat).multiply(STAGE_STANCE_LEFT);
    if (right) right.node.quaternion.copy(right.baseQuat).multiply(STAGE_STANCE_RIGHT);
    const spine = bones.get(SPINE_NAME);
    if (spine && this.fidget) {
      const sign = this.fidget.side === 'left' ? 1 : -1;
      const q = new THREE.Quaternion().setFromAxisAngle(WEIGHT_AXIS, sign * 0.035 * this.fidget.weight);
      // 固定站姿之后的小幅脊柱侧屈；从 base 重算，不累积，也不移动双脚。
      spine.node.quaternion.copy(spine.baseQuat).multiply(q);
      this.spineApplied = true;
    } else if (spine && this.spineApplied) {
      spine.node.quaternion.copy(spine.baseQuat);
      this.spineApplied = false;
    }
    this.applied = Boolean(left || right);
  }
}
