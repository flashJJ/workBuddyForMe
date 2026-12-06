import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import { VrmPropLayer } from '../vrm-prop-layer';
import { PROP_ROOT_NAME, type PropAssetLoader } from '../prop-asset';

/** v6.18：舞台道具统一在 propRoot 下 */
const stageProps = (stage: THREE.Object3D) =>
  stage.children.find((child) => child.name === PROP_ROOT_NAME)?.children ?? [];

/** v6.10：实例键——同一资产放多件（两把椅子） */
function setup() {
  const scene = new THREE.Object3D();
  const humanoid = { update: () => {}, getNormalizedBoneNode: () => null, getRawBoneNode: () => null };
  const vrm = { scene, humanoid } as unknown as VRM;
  const loader: PropAssetLoader = {
    load: async () => {
      const object = new THREE.Group();
      object.name = 'wbfm-prop';
      return object;
    },
  };
  return { layer: new VrmPropLayer(vrm, scene, undefined, loader), stage: scene };
}

const chairAt = (key: string, x: number) => ({
  id: key,
  prop: 'chair',
  x,
  y: 0,
  z: 0.2,
  rotationY: 0,
  scale: 1,
});

describe('舞台道具实例键（v6.10）', () => {
  it('同一资产可挂多实例，实例键决定对象名与回收', async () => {
    const { layer, stage } = setup();
    layer.syncStage([chairAt('chair-left', -0.3), chairAt('chair-right', 0.3)]);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(layer.debug.ids).toEqual(expect.arrayContaining(['chair-left', 'chair-right']));
    expect(stageProps(stage).some((child) => child.name === 'wbfm-prop-chair-left')).toBe(true);
    expect(stageProps(stage).some((child) => child.name === 'wbfm-prop-chair-right')).toBe(true);

    layer.syncStage([chairAt('chair-left', -0.3)]);
    expect(layer.debug.ids).toEqual(['chair-left']);
    expect(stageProps(stage).some((child) => child.name === 'wbfm-prop-chair-right')).toBe(false);

    layer.syncStage([]);
    expect(layer.debug.ids).toEqual([]);
  });
});
