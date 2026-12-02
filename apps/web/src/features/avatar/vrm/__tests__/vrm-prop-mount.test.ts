import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import { mountHandProp } from '../props/vrm-prop-mount';
import { PROPS } from '../props/prop-manifest';

/** 最小 VRM 桩：场景带 VRM0 的 π 旋转，手腕在原点上方 */
function makeRig(): { vrm: VRM; scene: THREE.Object3D } {
  const scene = new THREE.Object3D();
  scene.rotation.y = Math.PI;
  const hand = new THREE.Object3D();
  hand.position.set(-0.2, 0.8, 0);
  const middle = new THREE.Object3D();
  middle.position.set(0, -0.08, 0.02);
  hand.add(middle);
  scene.add(hand);
  scene.updateMatrixWorld(true);
  const humanoid = {
    update: () => {},
    getRawBoneNode: (name: string) =>
      name === 'rightHand' ? hand : name === 'rightMiddleProximal' ? middle : null,
    getNormalizedBoneNode: () => null,
  };
  return { vrm: { scene, humanoid } as unknown as VRM, scene };
}

function modelQuat(scene: THREE.Object3D, object: THREE.Object3D): THREE.Quaternion {
  const sceneQ = scene.getWorldQuaternion(new THREE.Quaternion()).invert();
  const propQ = object.getWorldQuaternion(new THREE.Quaternion());
  return sceneQ.multiply(propQ);
}

describe('mountHandProp 朝向锚定（v6.6）', () => {
  it('转身不把花转倒：模型空间朝向始终竖直', () => {
    const { vrm, scene } = makeRig();
    const spec = PROPS.flower;
    if (!spec) throw new Error('缺少 flower');
    const flower = new THREE.Group();
    const mounted = mountHandProp({
      vrm,
      object: flower,
      spec,
      hold: { hand: 'right', pose: 'pose.hold-stem' },
    });
    expect(mounted).toBe(true);

    const before = modelQuat(scene, flower);
    expect(before.angleTo(new THREE.Quaternion())).toBeCloseTo(0, 6);

    scene.rotation.y += Math.PI / 2;
    scene.updateMatrixWorld(true);
    expect(modelQuat(scene, flower).angleTo(before)).toBeCloseTo(0, 6);
  });
});
