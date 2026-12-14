import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import { VrmPropLayer } from '../vrm-prop-layer';

function setup() {
  const scene = new THREE.Object3D();
  const hand = new THREE.Object3D();
  const middle = new THREE.Object3D();
  hand.add(middle);
  scene.add(hand);
  const vrm = {
    scene,
    humanoid: {
      update: () => undefined,
      getNormalizedBoneNode: () => null,
      getRawBoneNode: (name: string) =>
        name === 'rightHand' ? hand : name === 'rightMiddleProximal' ? middle : null,
    },
  } as unknown as VRM;
  let resolve!: (object: THREE.Object3D) => void;
  const promise = new Promise<THREE.Object3D>((done) => { resolve = done; });
  const layer = new VrmPropLayer(vrm, scene, undefined, { load: () => promise });
  return { hand, layer, resolve };
}

describe('VrmPropLayer abort ownership', () => {
  it('旧 signal 不删除新 attempt 请求，晚到对象只挂载给当前 attempt', async () => {
    const { hand, layer, resolve } = setup();
    const first = new AbortController();
    const second = new AbortController();
    const oldPending = layer.attach('teacup', first.signal);
    layer.detach('teacup');
    const newPending = layer.attach('teacup', second.signal);
    first.abort();
    const object = new THREE.Group();
    resolve(object);

    await expect(oldPending).resolves.toBe(false);
    await expect(newPending).resolves.toBe(true);
    expect(hand.children).toContain(object);
  });
});
