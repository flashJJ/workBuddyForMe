import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import type { VrmAnimationRuntime } from '../../../animation/adapters/vrm';
import type { NormalizedBoneRef } from '../../../pose/bones';
import { VrmSeating } from '../seating/vrm-seating';

const LEG_NAMES = [
  'leftUpperLeg',
  'leftLowerLeg',
  'leftFoot',
  'rightUpperLeg',
  'rightLowerLeg',
  'rightFoot',
] as const;

/** 最小桩：没有髋骨 → rig 为空，验证的是「淡出后复位」而不是 IK 计算 */
function makeSeating(): {
  bones: Map<string, NormalizedBoneRef>;
  seating: VrmSeating;
} {
  const bones = new Map<string, NormalizedBoneRef>();
  for (const name of LEG_NAMES) {
    bones.set(name, { name, node: new THREE.Object3D(), baseQuat: new THREE.Quaternion() });
  }
  const anim = { applyPose: () => 1 } as unknown as VrmAnimationRuntime;
  const vrm = { scene: new THREE.Group() } as unknown as VRM;
  return { bones, seating: new VrmSeating(vrm, bones, anim) };
}

describe('VrmSeating（v6.3 关闭复位腿）', () => {
  it('坐姿淡出到 0 后腿骨回到绑定姿态', () => {
    const { bones, seating } = makeSeating();
    seating.setAnchor({ mode: 'desk' });
    seating.update(0.1);
    expect(seating.active).toBe(true);

    // 模拟坐姿/IK 写过的腿
    const left = bones.get('leftUpperLeg')!;
    left.node.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.8);

    seating.setAnchor(null);
    seating.update(0.5);
    expect(seating.active).toBe(false);
    expect(left.node.quaternion.angleTo(left.baseQuat)).toBeCloseTo(0, 5);
    expect(seating.depth).toBe(0);
  });

  it('入座权重到 1 后保持稳态，不会每帧误入淡出再淡入', () => {
    const { seating } = makeSeating();
    seating.setAnchor({ mode: 'desk' });
    for (let i = 0; i < 20; i += 1) seating.update(0.1);
    expect(seating.debug.weight).toBe(1);
    for (let i = 0; i < 30; i += 1) seating.update(0.033);
    expect(seating.debug.weight).toBe(1);
    expect(seating.active).toBe(true);
  });

  it('从未入座时不动腿', () => {
    const { bones, seating } = makeSeating();
    const left = bones.get('leftUpperLeg')!;
    left.node.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.4);

    seating.update(0.2);
    expect(left.node.quaternion.angleTo(left.baseQuat)).toBeCloseTo(0.4, 4);
  });
});
