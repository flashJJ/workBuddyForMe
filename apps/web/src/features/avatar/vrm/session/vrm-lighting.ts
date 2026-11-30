import * as THREE from 'three';
import { lightingRigFor, type StageLightingRig } from '@wbfm/shared/schemas';

export interface VrmLighting {
  /** 切换灯光 rig；null 恢复默认（等价 warm 之前的中性白光） */
  setRig(rig: StageLightingRig | null): void;
  dispose(): void;
}

/**
 * v6.2 M2：每席场景的灯光 rig。
 *
 * 与 CSS 叠色并存：CSS 负责背景氛围，这里负责角色受光。
 * 固定三盏动态灯（半球 + 主光 + 轮廓光），不投阴影，符合 v6.2 性能预算。
 */
export function createVrmLighting(scene: THREE.Scene): VrmLighting {
  const hemisphere = new THREE.HemisphereLight(0xffffff, 0x444444, 1.2);
  scene.add(hemisphere);

  const key = new THREE.DirectionalLight(0xffffff, 1.5);
  key.position.set(1, 2, 2);
  scene.add(key);

  // 轮廓光从背侧补边，强度由 preset 决定（none 为 0）
  const rim = new THREE.DirectionalLight(0xffffff, 0);
  rim.position.set(-1.2, 1.8, -1.5);
  scene.add(rim);

  const apply = (rig: StageLightingRig): void => {
    hemisphere.color.set(rig.hemisphere.sky);
    hemisphere.groundColor.set(rig.hemisphere.ground);
    hemisphere.intensity = rig.hemisphere.intensity;

    key.color.set(rig.key.color);
    key.intensity = rig.key.intensity;
    key.position.set(rig.key.position[0], rig.key.position[1], rig.key.position[2]);

    rim.color.set(rig.rim.color);
    rim.intensity = rig.rim.intensity;
  };

  apply(lightingRigFor('none'));

  return {
    setRig: (rig) => apply(rig ?? lightingRigFor('none')),
    dispose: () => {
      scene.remove(hemisphere);
      scene.remove(key);
      scene.remove(rim);
      hemisphere.dispose();
      key.dispose();
      rim.dispose();
    },
  };
}
