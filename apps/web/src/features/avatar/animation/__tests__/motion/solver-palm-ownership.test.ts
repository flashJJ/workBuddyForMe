import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { NormalizedBoneRef } from '../../../pose/bones';
import { ARM_INTENTS } from '@wbfm/motion/poses';

const { HANG } = ARM_INTENTS;
import { reapplyPalms, settleHangPalms, solveArm } from '../../arms/solver';

/** 最小双臂骨架（归一化 T-pose：手臂沿局部 ±X 展开） */
function makeRig() {
  const scene = new THREE.Object3D();
  const bones = new Map<string, NormalizedBoneRef>();
  for (const side of ['left', 'right'] as const) {
    const sign = side === 'left' ? 1 : -1;
    const upper = new THREE.Object3D();
    upper.position.set(sign * 0.2, 1.4, 0);
    scene.add(upper);
    const lower = new THREE.Object3D();
    lower.position.set(sign * 0.3, 0, 0);
    upper.add(lower);
    const hand = new THREE.Object3D();
    hand.position.set(sign * 0.3, 0, 0);
    lower.add(hand);
    bones.set(`${side}UpperArm`, { name: `${side}UpperArm`, node: upper, baseQuat: upper.quaternion.clone() });
    bones.set(`${side}LowerArm`, { name: `${side}LowerArm`, node: lower, baseQuat: lower.quaternion.clone() });
    bones.set(`${side}Hand`, { name: `${side}Hand`, node: hand, baseQuat: hand.quaternion.clone() });
  }
  scene.updateMatrixWorld(true);
  return { scene, bones };
}

/** 掌心法线（归一化骨架手骨局部 -Y）在世界空间的方向 */
function palmNormal(bones: Map<string, NormalizedBoneRef>, side: 'left' | 'right'): THREE.Vector3 {
  const hand = bones.get(`${side}Hand`)!;
  const q = hand.node.getWorldQuaternion(new THREE.Quaternion());
  return new THREE.Vector3(0, -1, 0).applyQuaternion(q).normalize();
}

describe('settleHangPalms：待机补正残留的腕 roll', () => {
  it('把上一段手势留下的腕部扭转滚回掌心朝内，且不改手臂方向', () => {
    const { scene, bones } = makeRig();
    const upper = bones.get('leftUpperArm')!.node;
    const lower = bones.get('leftLowerArm')!.node;
    const hand = bones.get('leftHand')!.node;
    // 归一化骨架 T-pose → 垂臂：左臂绕 Z 转 -90°，前臂朝下、掌心朝内（-X）
    upper.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), -Math.PI / 2);
    scene.updateMatrixWorld(true);
    const armBefore = upper.quaternion.clone();

    // 模拟手势/预览结束后残留：绕前臂轴（世界 -Y）扭了接近半圈
    const twist = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI * 0.9);
    const parentWorld = lower.getWorldQuaternion(new THREE.Quaternion());
    const handWorld = hand.getWorldQuaternion(new THREE.Quaternion());
    hand.quaternion.copy(parentWorld.invert().multiply(twist.multiply(handWorld)));
    scene.updateMatrixWorld(true);
    expect(palmNormal(bones, 'left').dot(new THREE.Vector3(-1, 0, 0))).toBeLessThan(0);

    settleHangPalms(bones, 0, 1);
    scene.updateMatrixWorld(true);

    // 左掌心朝身体中线（-X）；容差覆盖垂臂的 Z 前倾分量
    expect(palmNormal(bones, 'left').dot(new THREE.Vector3(-1, 0, 0))).toBeGreaterThan(0.8);
    expect(upper.quaternion.angleTo(armBefore)).toBeLessThan(1e-6);
  });
});

describe('掌心意图按骨架隔离', () => {
  it('A 角色的掌心意图不会被 B 角色的 reapplyPalms 消费', () => {
    const a = makeRig();
    const b = makeRig();
    solveArm(a.bones, 'right', HANG.right, 1, 0);
    const bHandBefore = b.bones.get('rightHand')!.node.quaternion.clone();

    reapplyPalms(b.bones);
    expect(b.bones.get('rightHand')!.node.quaternion.angleTo(bHandBefore)).toBeLessThan(1e-6);

    // A 自己的意图仍可在自己的骨架上消费（不抛错且不改 B）
    expect(() => reapplyPalms(a.bones)).not.toThrow();
    expect(b.bones.get('rightHand')!.node.quaternion.angleTo(bHandBefore)).toBeLessThan(1e-6);
  });
});
