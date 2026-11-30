import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { BoneMask } from '../../contracts';
import type { NormalizedBoneRef } from '../../../pose/bones';
import { VrmAnimationRuntime } from '../../adapters/vrm';
import { POSE_ARM_INTENTS } from '../../arms/pose-intents';
import { NORM_BONE_NAMES } from '../../mask';

/**
 * v6.1 T3.2：跨模型不变量（合成骨架版本的 golden）。
 *
 * 同一套手臂意图在「T-pose 直臂骨架」和「A-pose 斜臂骨架 + 不同骨长」上
 * 必须解出相同的世界方向；这正是欧拉坐标做不到、而本次线上问题的根因。
 * 真机三模型截图（T4.1）在此之上补资产差异。
 */

const ACCENT: BoneMask = {
  include: ['spine', 'head', 'leftArm', 'rightArm', 'leftLeg', 'rightLeg'],
};

function ref(name: string, node: THREE.Object3D): NormalizedBoneRef {
  return { name, node, baseQuat: node.quaternion.clone() };
}

/** rest：tpose = 手臂沿 ±X；apose = 手臂斜向下 + 骨长不同 */
function makeRig(rest: 'tpose' | 'apose') {
  const scene = new THREE.Object3D();
  const bones = new Map<string, NormalizedBoneRef>();
  for (const name of NORM_BONE_NAMES) {
    if (name.endsWith('Arm') || name.endsWith('Hand')) continue;
    const node = new THREE.Object3D();
    scene.add(node);
    bones.set(name, ref(name, node));
  }
  const lowerOffset: [number, number, number] =
    rest === 'tpose' ? [0, 0.26, 0] : [0.16, -0.24, 0];
  const handOffset: [number, number, number] =
    rest === 'tpose' ? [0, 0.25, 0] : [0.14, -0.21, 0.02];
  for (const side of ['left', 'right'] as const) {
    const sign = side === 'left' ? 1 : -1;
    const upper = new THREE.Object3D();
    upper.position.set(sign * 0.2, 1.4, 0);
    scene.add(upper);
    const lower = new THREE.Object3D();
    lower.position.set(lowerOffset[0] * sign, lowerOffset[1], lowerOffset[2]);
    upper.add(lower);
    const hand = new THREE.Object3D();
    hand.position.set(handOffset[0] * sign, handOffset[1], handOffset[2]);
    lower.add(hand);
    bones.set(`${side}UpperArm`, ref(`${side}UpperArm`, upper));
    bones.set(`${side}LowerArm`, ref(`${side}LowerArm`, lower));
    bones.set(`${side}Hand`, ref(`${side}Hand`, hand));
  }
  scene.updateMatrixWorld(true);
  return { scene, bones };
}

function worldDir(bones: Map<string, NormalizedBoneRef>, from: string, to: string): THREE.Vector3 {
  const a = bones.get(from)!.node.getWorldPosition(new THREE.Vector3());
  const b = bones.get(to)!.node.getWorldPosition(new THREE.Vector3());
  return b.sub(a).normalize();
}

const CASES = [
  { motion: 'motion.palm-up', ms: 1000, pose: 'pose.palm-up' },
  { motion: 'motion.clap', ms: 300, pose: 'pose.clap' },
  { motion: 'motion.tidy-hem', ms: 1000, pose: 'pose.tidy-hem' },
  { motion: 'motion.point', ms: 1000, pose: 'pose.point-right' },
  { motion: 'motion.salute', ms: 1000, pose: 'pose.salute' },
] as const;

describe('手臂意图跨模型一致（T-pose vs A-pose）', () => {
  for (const testCase of CASES) {
    it(`${testCase.pose}：两种绑定解出同一世界方向`, () => {
      const intent = POSE_ARM_INTENTS[testCase.pose];
      expect(intent).toBeDefined();
      for (const rest of ['tpose', 'apose'] as const) {
        const { scene, bones } = makeRig(rest);
        const runtime = new VrmAnimationRuntime(bones);
        runtime.captureBase();
        runtime.applyMotion(testCase.motion, testCase.ms, 1, 0, ACCENT);
        scene.updateMatrixWorld(true);
        for (const side of ['left', 'right'] as const) {
          const upper = new THREE.Vector3(...intent![side].upper).normalize();
          const lower = new THREE.Vector3(...intent![side].lower).normalize();
          const upperDir = worldDir(bones, `${side}UpperArm`, `${side}LowerArm`);
          const lowerDir = worldDir(bones, `${side}LowerArm`, `${side}Hand`);
          expect(upperDir.angleTo(upper), `${rest}.${side}.upper`).toBeLessThan(0.02);
          expect(lowerDir.angleTo(lower), `${rest}.${side}.lower`).toBeLessThan(0.02);
        }
      }
    });
  }
});
