import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { NormalizedBoneRef } from '../../../pose/bones';
import { createVrmSkeleton } from '../../adapters/vrm';
import { POSE_EXECUTORS } from '../../adapters/vrm-executors';
import { NORM_BONE_NAMES } from '../../mask';
import { PROP_GRIPS } from '../../arms/prop-grips';
import { loadModelRig, modelPath } from './vrm-rig';

/**
 * v6.6：持物 grip 的真机骨架取证。
 *
 * 用内置 VRM0 的真实骨长求解手臂意图，检查掌心世界法线与手指弯曲度：
 * - 杯：掌心朝上（+Y）；
 * - 花/手机/麦克风：右手掌心朝身体中线（+X）；
 * - 握柄手型比托杯更弯。
 */

const PALM_LOCAL = new THREE.Vector3(0, -1, 0);
const UP = new THREE.Vector3(0, 1, 0);
const INWARD = new THREE.Vector3(1, 0, 0);

function applyGrip(poseId: string): Map<string, NormalizedBoneRef> {
  const rig = loadModelRig(modelPath('xuetuan'), NORM_BONE_NAMES, { rotateVRM0: true });
  const skeleton = createVrmSkeleton(rig.bones, { x: -1, z: -1 });
  skeleton.capture();
  const executor = POSE_EXECUTORS[poseId];
  if (!executor) throw new Error(`缺少持物执行器：${poseId}`);
  executor(skeleton, rig.bones, 1, 0, 0);
  return rig.bones;
}

function palmNormal(bones: Map<string, NormalizedBoneRef>): THREE.Vector3 {
  const hand = bones.get('rightHand');
  if (!hand) throw new Error('rig 缺少右手');
  return PALM_LOCAL.clone()
    .applyQuaternion(hand.node.getWorldQuaternion(new THREE.Quaternion()))
    .normalize();
}

function fingerAngle(bones: Map<string, NormalizedBoneRef>): number {
  const finger = bones.get('rightIndexProximal');
  if (!finger) throw new Error('rig 缺少食指');
  return new THREE.Quaternion().angleTo(finger.node.quaternion);
}

describe('持物 grip 审计', () => {
  it('茶杯：掌心朝上托住', () => {
    const normal = palmNormal(applyGrip(PROP_GRIPS.cup.poseId));
    expect(normal.dot(UP)).toBeGreaterThan(0.85);
  });

  it.each(['stem', 'phone', 'mic'] as const)('%s：掌心朝身体中线', (id) => {
    const normal = palmNormal(applyGrip(PROP_GRIPS[id].poseId));
    expect(normal.dot(INWARD)).toBeGreaterThan(0.85);
  });

  it('握柄手型比托杯更弯', () => {
    const stem = fingerAngle(applyGrip(PROP_GRIPS.stem.poseId));
    const cup = fingerAngle(applyGrip(PROP_GRIPS.cup.poseId));
    expect(stem).toBeGreaterThan(cup);
    expect(cup).toBeGreaterThan(0.1);
  });
});
