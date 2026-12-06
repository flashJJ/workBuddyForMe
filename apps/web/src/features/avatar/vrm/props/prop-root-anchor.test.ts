import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import { VrmPropLayer, type PropAssetLoader } from './vrm-prop-layer';
import { PROPS } from './prop-manifest';

const ROOT_NAME = 'wbfm-prop-root';

function stub() {
  const created: THREE.Object3D[] = [];
  const loader: PropAssetLoader = {
    load: async () => {
      const object = new THREE.Group();
      created.push(object);
      return object;
    },
  };
  const stage = new THREE.Object3D();
  const hand = new THREE.Object3D();
  const middle = new THREE.Object3D();
  hand.add(middle);
  const leftHand = new THREE.Object3D();
  const leftMiddle = new THREE.Object3D();
  leftHand.add(leftMiddle);
  stage.add(hand, leftHand);
  const vrm = {
    scene: stage,
    humanoid: {
      update: () => {},
      getNormalizedBoneNode: () => null,
      getRawBoneNode: (name: string) =>
        name === 'rightHand' ? hand : name === 'rightMiddleProximal' ? middle
          : name === 'leftHand' ? leftHand : name === 'leftMiddleProximal' ? leftMiddle : null,
    },
  } as unknown as VRM;
  return { vrm, stage, loader, created };
}

const rootOf = (stage: THREE.Object3D) => stage.children.find((child) => child.name === ROOT_NAME)!;

describe('v6.18 道具根锚点契约', () => {
  it('propRoot 跟锚点并随角色缩放，落点保持比例', async () => {
    const { vrm, stage, loader, created } = stub();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader);
    await expect(layer.show('table')).resolves.toBe(true);
    const object = created[0]!;
    const root = rootOf(stage);

    layer.syncRoot({ x: 2, y: 0.1, z: 1, yaw: Math.PI / 2 }, 0.8);
    expect(root.scale.x).toBeCloseTo(0.8);
    expect(root.position.toArray()).toEqual([2, 0.1, 1]);
    expect(root.rotation.y).toBeCloseTo(Math.PI / 2);
    expect(object.position.x).toBeCloseTo(PROPS.table!.position![0]!);
    expect(object.scale.x).toBeCloseTo(PROPS.table!.scale ?? 1);

    const worldA = object.getWorldPosition(new THREE.Vector3());
    layer.syncRoot({ x: 2, y: 0.1, z: 1, yaw: Math.PI / 2 }, 1.3);
    const worldB = object.getWorldPosition(new THREE.Vector3());
    const local = new THREE.Vector3(...PROPS.table!.position!)
      .applyAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    const anchor = new THREE.Vector3(2, 0.1, 1);
    // 落点与尺寸一起随角色缩放：世界偏移 = 创作落点 × sceneScale
    expect(worldA.distanceTo(anchor)).toBeCloseTo(local.length() * 0.8, 5);
    expect(worldB.distanceTo(anchor)).toBeCloseTo(local.length() * 1.3, 5);
    expect(worldB.x).toBeCloseTo(anchor.x + local.x * 1.3, 6);
    expect(worldB.z).toBeCloseTo(anchor.z + local.z * 1.3, 6);
  });

  it('场景缩放不作用到手持道具', async () => {
    const { vrm, stage, loader, created } = stub();
    const layer = new VrmPropLayer(vrm, stage, undefined, loader);
    await expect(layer.attach('teacup')).resolves.toBe(true);
    layer.syncRoot({ x: 0, y: 0, z: 0, yaw: 0 }, 1.2);
    expect(created[0]?.scale.x).toBe(1);
  });
});
