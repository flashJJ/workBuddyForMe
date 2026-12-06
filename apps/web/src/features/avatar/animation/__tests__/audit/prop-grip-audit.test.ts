import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { NormalizedBoneRef } from '../../../pose/bones';
import { createVrmSkeleton } from '../../adapters/vrm';
import { POSE_EXECUTORS } from '../../adapters/vrm-executors';
import { NORM_BONE_NAMES } from '../../mask';
import { applyPose } from '../../pose';
import { POSES, PROP_GRIPS } from '@wbfm/motion/poses';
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

/**
 * @param overlayPoseId 先叠加的身体姿势（如鞠躬）：用于验证脊柱/肩带偏移后
 *   grip 是否仍在「叠加态」成立，而不是只在站立基准通过。
 */
function applyGrip(poseId: string, overlayPoseId?: string): Map<string, NormalizedBoneRef> {
  const rig = loadModelRig(modelPath('xuetuan'), NORM_BONE_NAMES, { rotateVRM0: true });
  const skeleton = createVrmSkeleton(rig.bones, { x: -1, z: -1 });
  skeleton.capture();
  if (overlayPoseId) {
    const overlay = POSES.find((pose) => pose.id === overlayPoseId);
    if (!overlay) throw new Error(`缺少叠加态姿势：${overlayPoseId}`);
    applyPose(skeleton, overlay, { weight: 1 });
    rig.scene.updateMatrixWorld(true);
  }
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

function thumbTipDistance(bones: Map<string, NormalizedBoneRef>, finger: 'Index' | 'Middle'): number {
  const tip = bones.get('rightThumbDistal');
  const target = bones.get(`right${finger}Distal`);
  if (!tip || !target) throw new Error('rig 缺少拇指/手指远节');
  tip.node.updateWorldMatrix(true, false);
  target.node.updateWorldMatrix(true, false);
  return tip.node.getWorldPosition(new THREE.Vector3())
    .distanceTo(target.node.getWorldPosition(new THREE.Vector3()));
}

/** 拳孔轴 = 指向 × 掌心法线；竖直伞杆必须与它同向，否则手会横卡在杆上 */
function holeAxis(bones: Map<string, NormalizedBoneRef>): THREE.Vector3 {
  const hand = bones.get('rightHand');
  const knuckle = bones.get('rightMiddleProximal');
  if (!hand || !knuckle) throw new Error('rig 缺少右手/中指根');
  const wrist = hand.node.getWorldPosition(new THREE.Vector3());
  const knucklePos = knuckle.node.getWorldPosition(new THREE.Vector3());
  const fingerDir = knucklePos.sub(wrist).normalize();
  return new THREE.Vector3().crossVectors(fingerDir, palmNormal(bones)).normalize();
}

describe('持物 grip 审计', () => {
  it('茶杯：掌心朝上托住', () => {
    const normal = palmNormal(applyGrip(PROP_GRIPS.cup.poseId));
    expect(normal.dot(UP)).toBeGreaterThan(0.85);
  });

  it.each(['stem', 'phone', 'mic', 'book'] as const)('%s：掌心朝身体中线', (id) => {
    const normal = palmNormal(applyGrip(PROP_GRIPS[id].poseId));
    expect(normal.dot(INWARD)).toBeGreaterThan(0.85);
  });

  it('握柄手型比托杯更弯', () => {
    const stem = fingerAngle(applyGrip(PROP_GRIPS.stem.poseId));
    const cup = fingerAngle(applyGrip(PROP_GRIPS.cup.poseId));
    expect(stem).toBeGreaterThan(cup);
    expect(cup).toBeGreaterThan(0.1);
  });

  it('雨伞：拳孔轴保持竖直，前臂不能垂落（B-121）', () => {
    const axis = holeAxis(applyGrip(PROP_GRIPS.umbrella.poseId));
    expect(Math.abs(axis.dot(UP))).toBeGreaterThan(0.85);
  });

  it('雨伞：拇指横过拳面并靠近食指/中指，不再向外躺开（B-125）', () => {
    const bones = applyGrip(PROP_GRIPS.umbrella.poseId);
    expect(thumbTipDistance(bones, 'Index')).toBeLessThan(0.04);
    expect(thumbTipDistance(bones, 'Middle')).toBeLessThan(0.045);
  });

  it('雨伞：鞠躬叠加态下拳孔轴仍竖直（B-123 叠加态审计）', () => {
    const bones = applyGrip(PROP_GRIPS.umbrella.poseId, 'pose.bow');
    // 肩带随躯干前下移后，求解器仍应把拳孔轴对齐到竖直伞杆
    const axis = holeAxis(bones);
    expect(Math.abs(axis.dot(UP))).toBeGreaterThan(0.8);
    // 手指屈曲不受躯干姿势影响（手型由 grip 独占写）
    expect(fingerAngle(bones)).toBeGreaterThan(0.1);
  });
});
