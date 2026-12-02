import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { POSES } from '@wbfm/motion/poses';
import { applyPose } from '../../pose';
import { createVrmSkeleton } from '../../adapters/vrm';
import type { PoseDefinition } from '../../contracts';
import { MODEL_FILES, loadModelRig, modelPath } from './vrm-rig';

/**
 * v6.6：坐标系归一的回归取证。
 *
 * 内置资产都是 VRM0：骨骼局部 +X/+Z 相对身体语义与 VRM1 相反，rigFrame 固定 -1。
 * 场景是否转 π 只改变世界朝向，不改变「向角色前方倾」的判定：
 * - 运行时：场景转 π，角色朝世界 +Z；
 * - 未旋转副本：角色朝世界 -Z。
 * 若回退躯干归一，两个分支的头部位移都会反向，本用例失败。
 */

const KEEP = [
  'hips',
  'spine',
  'chest',
  'neck',
  'head',
  'leftUpperArm',
  'leftLowerArm',
  'leftHand',
  'rightUpperArm',
  'rightLowerArm',
  'rightHand',
  'rightIndexProximal',
];

function poseOf(id: string): PoseDefinition {
  const pose = POSES.find((item) => item.id === id);
  if (!pose) throw new Error(`缺少姿势：${id}`);
  return pose;
}

/** 应用姿势后头部的世界 Z 位移（米）；facing = 角色朝向的世界 Z 符号 */
function headDeltaZ(file: string, poseId: string, rotate: boolean): number {
  const rig = loadModelRig(modelPath(file), KEEP, { rotateVRM0: rotate });
  // 骨骼轴相对身体的镜像由模型版本决定，与场景是否转 π 无关
  const skeleton = createVrmSkeleton(rig.bones, { x: -1, z: -1 });
  skeleton.capture();
  const head = rig.bones.get('head');
  if (!head) throw new Error('rig 缺少 head');
  rig.scene.updateMatrixWorld(true);
  const before = head.node.getWorldPosition(new THREE.Vector3());
  applyPose(skeleton, poseOf(poseId), { additive: false });
  const after = head.node.getWorldPosition(new THREE.Vector3());
  return after.z - before.z;
}

function expectForward(file: string, poseId: string): void {
  for (const rotate of [true, false]) {
    const facing = rotate ? 1 : -1;
    const delta = headDeltaZ(file, poseId, rotate);
    expect(delta * facing, `${file} ${poseId} rotate=${rotate}`).toBeGreaterThan(0.002);
  }
}

function expectBackward(file: string, poseId: string): void {
  for (const rotate of [true, false]) {
    const facing = rotate ? 1 : -1;
    const delta = headDeltaZ(file, poseId, rotate);
    expect(delta * facing, `${file} ${poseId} rotate=${rotate}`).toBeLessThan(-0.002);
  }
}

describe('姿势坐标系归一', () => {
  it.each([...MODEL_FILES])('%s：鞠躬/拥抱/干饭向前，打哈欠向后', (file) => {
    expectForward(file, 'pose.bow');
    expectForward(file, 'pose.hug');
    expectForward(file, 'pose.eat-hold');
    expectBackward(file, 'pose.yawn');
  });

  it('手型不被躯干归一带走', () => {
    for (const file of MODEL_FILES) {
      const quats: string[] = [];
      for (const rotate of [true, false]) {
        const rig = loadModelRig(modelPath(file), KEEP, { rotateVRM0: rotate });
        const skeleton = createVrmSkeleton(rig.bones, { x: -1, z: -1 });
        skeleton.capture();
        const finger = rig.bones.get('rightIndexProximal');
        if (!finger) throw new Error('rig 缺少手指');
        applyPose(skeleton, poseOf('pose.hand-right-fist'), { additive: false });
        quats.push(finger.node.quaternion.toArray().map((value) => value.toFixed(6)).join(','));
      }
      expect(quats[0], file).toBe(quats[1]);
    }
  });
});
