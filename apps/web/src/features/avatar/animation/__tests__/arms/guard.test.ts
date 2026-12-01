import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { NormalizedBoneRef } from '../../../pose/bones';
import { guardArmHang } from '../../arms/guard';

type Side = 'left' | 'right';
const DOWN = new THREE.Vector3(0, -1, 0);

function ref(name: string, node: THREE.Object3D): NormalizedBoneRef {
  return { name, node, baseQuat: node.quaternion.clone() };
}

/** 造两条对称手臂；`offset` 是肘相对肩的局部位移（决定手臂方向） */
function makeRig(offset: (sign: number) => THREE.Vector3): {
  root: THREE.Group;
  bones: Map<string, NormalizedBoneRef>;
} {
  const root = new THREE.Group();
  const bones = new Map<string, NormalizedBoneRef>();
  for (const side of ['left', 'right'] as const satisfies readonly Side[]) {
    const sign = side === 'left' ? 1 : -1;
    const upper = new THREE.Object3D();
    upper.position.set(sign * 0.2, 1.4, 0);
    const lower = new THREE.Object3D();
    lower.position.copy(offset(sign));
    const hand = new THREE.Object3D();
    hand.position.copy(offset(sign));
    lower.add(hand);
    upper.add(lower);
    root.add(upper);
    bones.set(`${side}UpperArm`, ref(`${side}UpperArm`, upper));
    bones.set(`${side}LowerArm`, ref(`${side}LowerArm`, lower));
    bones.set(`${side}Hand`, ref(`${side}Hand`, hand));
  }
  root.updateMatrixWorld(true);
  return { root, bones };
}

function armDir(bones: Map<string, NormalizedBoneRef>, side: Side): THREE.Vector3 {
  const upper = bones.get(`${side}UpperArm`)!.node;
  const lower = bones.get(`${side}LowerArm`)!.node;
  return lower
    .getWorldPosition(new THREE.Vector3())
    .sub(upper.getWorldPosition(new THREE.Vector3()))
    .normalize();
}

describe('v6.3：待机手臂自适应收臂', () => {
  it('手臂接近水平时收回到接近竖直', () => {
    const { bones } = makeRig((sign) => new THREE.Vector3(sign * 0.25, 0, 0));
    expect(armDir(bones, 'left').angleTo(DOWN)).toBeCloseTo(Math.PI / 2, 2);

    guardArmHang(bones, 1, 0);

    for (const side of ['left', 'right'] as const) {
      const dir = armDir(bones, side);
      expect(dir.y).toBeLessThan(-0.9);
      expect(dir.angleTo(DOWN)).toBeLessThan(0.4);
    }
  });

  it('已经垂臂时不写骨骼（容差内不动）', () => {
    const { bones } = makeRig(() => new THREE.Vector3(0, -0.25, 0));
    const before = bones.get('leftUpperArm')!.node.quaternion.clone();

    guardArmHang(bones, 1, 0);

    expect(bones.get('leftUpperArm')!.node.quaternion.angleTo(before)).toBeCloseTo(0, 5);
    expect(armDir(bones, 'left').angleTo(DOWN)).toBeLessThan(0.01);
  });

  it('半程外张只补一部分，保留 clip 姿态', () => {
    const { bones } = makeRig(() => new THREE.Vector3(0.19, -0.16, 0));
    const before = armDir(bones, 'left').angleTo(DOWN);
    expect(before).toBeGreaterThan(0.6);

    guardArmHang(bones, 1, 0);

    const after = armDir(bones, 'left').angleTo(DOWN);
    expect(after).toBeLessThan(before);
    expect(after).toBeGreaterThan(0.2);
  });
});
