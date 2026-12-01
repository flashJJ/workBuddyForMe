import * as THREE from 'three';
import { describe, expect, it } from 'vitest';
import type { VRM } from '@pixiv/three-vrm';
import { applyOutfitTexture, createOutfitState, outfitSpecFor } from '../session/vrm-outfit';

function vrmStub() {
  const original = new THREE.Texture();
  const mesh = new THREE.Mesh(
    new THREE.BufferGeometry(),
    new THREE.MeshStandardMaterial({ map: original }),
  );
  mesh.name = 'up';
  const scene = new THREE.Group();
  scene.add(mesh);
  return {
    vrm: { scene } as unknown as VRM,
    material: mesh.material as THREE.MeshStandardMaterial,
    original,
  };
}

describe('v6.2 M4：衣橱贴图替换', () => {
  it('命中试点 id 才返回贴图配置', () => {
    expect(outfitSpecFor('xuetuan-night')?.url).toBe('/vrm/outfits/xuetuan-night.webp');
    expect(outfitSpecFor('default')).toBeNull();
    expect(outfitSpecFor(null)).toBeNull();
  });

  it('替换服装 albedo，切回默认时恢复原贴图', () => {
    const { vrm, material, original } = vrmStub();
    const state = createOutfitState();
    const variant = new THREE.Texture();
    const load = (url: string, onLoad: (texture: THREE.Texture) => void) => {
      expect(url).toBe('/vrm/outfits/xuetuan-night.webp');
      onLoad(variant);
    };

    applyOutfitTexture(vrm, 'xuetuan-night', state, load);
    expect(material.map).toBe(variant);
    expect(variant.flipY).toBe(false);
    expect(variant.colorSpace).toBe(THREE.SRGBColorSpace);

    applyOutfitTexture(vrm, null, state, load);
    expect(material.map).toBe(original);
  });

  it('贴图加载中切回默认：迟到的回调用 isCurrent 丢弃，不覆盖默认服装', () => {
    const { vrm, material, original } = vrmStub();
    const state = createOutfitState();
    let landing: ((texture: THREE.Texture) => void) | null = null;
    let current: string | null = 'xuetuan-night';
    const load = (_url: string, onLoad: (texture: THREE.Texture) => void) => {
      landing = onLoad;
    };

    applyOutfitTexture(vrm, 'xuetuan-night', state, load, () => current === 'xuetuan-night');
    current = null;
    applyOutfitTexture(vrm, null, state, load, () => current === 'xuetuan-night');
    expect(material.map).toBe(original);

    // 迟到回调：即便贴图此刻才回来，也不能贴到已恢复默认的网格上
    landing!(new THREE.Texture());
    expect(material.map).toBe(original);
  });

  it('节点不存在时安全跳过', () => {
    const vrm = { scene: new THREE.Group() } as unknown as VRM;
    const state = createOutfitState();
    expect(() =>
      applyOutfitTexture(vrm, 'xuetuan-night', state, (_url, onLoad) => onLoad(new THREE.Texture())),
    ).not.toThrow();
  });
});
