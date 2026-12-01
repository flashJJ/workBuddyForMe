import * as THREE from 'three';
import { createVrmLighting, type VrmLighting } from './vrm-lighting';
import {
  createVrmOutfitRuntime,
  type VrmOutfitRuntime,
} from './vrm-outfit';

export interface VrmSceneRig {
  scene: THREE.Scene;
  camera: THREE.PerspectiveCamera;
  renderer: THREE.WebGLRenderer;
  lighting: VrmLighting;
  outfit: VrmOutfitRuntime;
  dispose(): void;
}

/** v6.2 M4：VRM 会话的渲染脚手架（scene/相机/renderer/灯光/衣橱），便于控行数 */
export function createVrmSceneRig(host: HTMLElement): VrmSceneRig {
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(35, 1, 0.01, 100);
  camera.position.set(0, 1.2, 2.5);
  camera.lookAt(0, 1, 0);
  const renderer = new THREE.WebGLRenderer({ antialias: true, alpha: true });
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.setClearColor(0x000000, 0);
  host.appendChild(renderer.domElement);
  const lighting = createVrmLighting(scene);
  const outfit = createVrmOutfitRuntime();
  return {
    scene,
    camera,
    renderer,
    lighting,
    outfit,
    dispose: () => {
      lighting.dispose();
      outfit.dispose();
      renderer.dispose();
      renderer.forceContextLoss();
      renderer.domElement.remove();
    },
  };
}
