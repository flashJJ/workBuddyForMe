import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import { STAGE_LIGHTING_RIGS, STAGE_LIGHTING_MAX_DYNAMIC_LIGHTS } from '@wbfm/shared/schemas';
import { createVrmLighting } from './vrm-lighting';

function lights(scene: THREE.Scene): THREE.Light[] {
  return scene.children.filter((child): child is THREE.Light => (child as THREE.Light).isLight);
}

describe('createVrmLighting 场景灯', () => {
  it('固定三盏动态灯且不开阴影（符合 3 灯预算）', () => {
    const scene = new THREE.Scene();
    createVrmLighting(scene);
    const created = lights(scene);
    expect(created).toHaveLength(STAGE_LIGHTING_MAX_DYNAMIC_LIGHTS);
    expect(created.filter((light) => light.castShadow)).toHaveLength(0);
    expect(created.filter((light) => light instanceof THREE.HemisphereLight)).toHaveLength(1);
    expect(created.filter((light) => light instanceof THREE.DirectionalLight)).toHaveLength(2);
  });

  it('warm rig 写入颜色与强度，null 恢复默认', () => {
    const scene = new THREE.Scene();
    const lighting = createVrmLighting(scene);
    const warm = STAGE_LIGHTING_RIGS.warm;
    lighting.setRig(warm);
    const hemisphere = lights(scene).find((l) => l instanceof THREE.HemisphereLight) as THREE.HemisphereLight;
    const key = lights(scene).find(
      (l) => l instanceof THREE.DirectionalLight && l.intensity === warm.key.intensity,
    ) as THREE.DirectionalLight;
    expect(`#${hemisphere.color.getHexString()}`).toBe(warm.hemisphere.sky);
    expect(hemisphere.groundColor.getHexString()).toBe(warm.hemisphere.ground.slice(1));
    expect(hemisphere.intensity).toBe(warm.hemisphere.intensity);
    expect(`#${key.color.getHexString()}`).toBe(warm.key.color);
    expect(key.position.toArray()).toEqual(warm.key.position);

    lighting.setRig(null);
    expect(`#${hemisphere.color.getHexString()}`).toBe(STAGE_LIGHTING_RIGS.none.hemisphere.sky);
    expect(hemisphere.intensity).toBe(STAGE_LIGHTING_RIGS.none.hemisphere.intensity);
    // none 没有轮廓光：背侧补光强度归零
    const rim = lights(scene).filter((l) => l instanceof THREE.DirectionalLight && l.intensity === 0);
    expect(rim).toHaveLength(1);
  });

  it('dispose 从场景移除全部灯光', () => {
    const scene = new THREE.Scene();
    const lighting = createVrmLighting(scene);
    lighting.dispose();
    expect(lights(scene)).toHaveLength(0);
  });
});
