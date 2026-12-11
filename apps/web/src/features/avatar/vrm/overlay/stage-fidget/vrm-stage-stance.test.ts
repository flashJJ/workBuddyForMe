import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { NormalizedBoneRef } from '../../../pose/bones';
import { VrmStageStance } from './vrm-stage-stance';

function makeBone(name: string): NormalizedBoneRef {
  return { name, node: new THREE.Object3D(), baseQuat: new THREE.Quaternion() };
}
function makeBones(): Map<string, NormalizedBoneRef> {
  return new Map(['leftUpperLeg', 'rightUpperLeg', 'spine', 'leftFoot', 'rightFoot']
    .map((name) => [name, makeBone(name)] as const));
}

describe('VrmStageStance', () => {
  it('关闭时复位大腿和脊柱，不碰脚踝', () => {
    const bones = makeBones(); const stance = new VrmStageStance();
    const left = bones.get('leftUpperLeg')!; const spine = bones.get('spine')!;
    const foot = bones.get('leftFoot')!;
    stance.setEnabled(true); stance.setFidget({ side: 'left', weight: 1 }); stance.apply(bones);
    expect(left.node.quaternion.angleTo(left.baseQuat)).toBeGreaterThan(0.05);
    expect(spine.node.quaternion.angleTo(spine.baseQuat)).toBeGreaterThan(0.01);
    expect(foot.node.quaternion.angleTo(foot.baseQuat)).toBeLessThan(1e-6);
    stance.setEnabled(false); stance.apply(bones);
    expect(left.node.quaternion.angleTo(left.baseQuat)).toBeLessThan(1e-6);
    expect(spine.node.quaternion.angleTo(spine.baseQuat)).toBeLessThan(1e-6);
  });

  it('行为接管时不覆盖腿，结束后恢复站姿', () => {
    const bones = makeBones(); const stance = new VrmStageStance(); const left = bones.get('leftUpperLeg')!;
    stance.setEnabled(true); stance.apply(bones); const angle = left.node.quaternion.angleTo(left.baseQuat);
    left.node.quaternion.setFromAxisAngle(new THREE.Vector3(1, 0, 0), 0.35);
    stance.apply(bones, true); expect(left.node.quaternion.angleTo(left.baseQuat)).toBeCloseTo(0.35, 4);
    stance.apply(bones); expect(left.node.quaternion.angleTo(left.baseQuat)).toBeCloseTo(angle, 4);
  });
});
