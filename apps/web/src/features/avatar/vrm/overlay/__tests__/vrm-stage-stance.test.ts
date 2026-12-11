import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { NormalizedBoneRef } from '../../../pose/bones';
import { VrmStageStance } from '../vrm-stage-stance';

function makeBone(name: string): NormalizedBoneRef {
  return { name, node: new THREE.Object3D(), baseQuat: new THREE.Quaternion() };
}

function makeBones(): Map<string, NormalizedBoneRef> {
  return new Map(
    ['leftUpperLeg', 'rightUpperLeg'].map((name) => [name, makeBone(name)] as const),
  );
}

describe('VrmStageStance（v6.3 关闭复位）', () => {
  it('开启时上腿外旋，关闭后还原绑定姿态', () => {
    const bones = makeBones();
    const stance = new VrmStageStance();
    const left = bones.get('leftUpperLeg')!;
    const right = bones.get('rightUpperLeg')!;

    stance.setEnabled(true);
    stance.apply(bones);
    expect(left.node.quaternion.angleTo(left.baseQuat)).toBeGreaterThan(0.05);
    expect(right.node.quaternion.angleTo(right.baseQuat)).toBeGreaterThan(0.05);

    stance.setEnabled(false);
    stance.apply(bones);
    expect(left.node.quaternion.angleTo(left.baseQuat)).toBeCloseTo(0, 5);
    expect(right.node.quaternion.angleTo(right.baseQuat)).toBeCloseTo(0, 5);
  });

  it('从未开启时不动腿，不覆盖其他层的腿姿', () => {
    const bones = makeBones();
    const stance = new VrmStageStance();
    const left = bones.get('leftUpperLeg')!;
    left.node.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.4);

    stance.apply(bones);
    expect(left.node.quaternion.angleTo(left.baseQuat)).toBeCloseTo(0.4, 4);
  });

  it('只复位一次：关闭后其他层写入的腿姿不被持续覆盖', () => {
    const bones = makeBones();
    const stance = new VrmStageStance();
    const left = bones.get('leftUpperLeg')!;
    stance.setEnabled(true);
    stance.apply(bones);
    stance.setEnabled(false);
    stance.apply(bones);

    left.node.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.3);
    stance.apply(bones);
    expect(left.node.quaternion.angleTo(left.baseQuat)).toBeCloseTo(0.3, 4);
  });

  it('v6.11 行为接管腿部时让位，结束后恢复站姿', () => {
    const bones = makeBones();
    const stance = new VrmStageStance();
    const left = bones.get('leftUpperLeg')!;
    stance.setEnabled(true);
    stance.apply(bones);
    const stanceAngle = left.node.quaternion.angleTo(left.baseQuat);
    expect(stanceAngle).toBeGreaterThan(0.05);

    // 行为本帧写了腿：站姿不得覆盖
    left.node.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.35);
    stance.apply(bones, true);
    expect(left.node.quaternion.angleTo(left.baseQuat)).toBeCloseTo(0.35, 4);

    // 行为结束：下一帧恢复外旋
    stance.apply(bones);
    expect(left.node.quaternion.angleTo(left.baseQuat)).toBeCloseTo(stanceAngle, 4);
  });
});
