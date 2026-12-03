import * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type { PropSpec } from './prop-manifest';

/** 资产加载器可注入，单测无需真的解析 GLB */
export interface PropAssetLoader {
  load(url: string): Promise<THREE.Object3D>;
}

export class GltfPropLoader implements PropAssetLoader {
  private readonly loader = new GLTFLoader();

  async load(url: string): Promise<THREE.Object3D> {
    const gltf = await this.loader.loadAsync(url);
    return gltf.scene;
  }
}

export function disposeObject(root: THREE.Object3D): void {
  root.traverse((node) => {
    const mesh = node as THREE.Mesh;
    if (!(mesh as unknown as { isMesh?: boolean }).isMesh) return;
    mesh.geometry?.dispose();
    const material = mesh.material;
    if (Array.isArray(material)) for (const item of material) item.dispose();
    else material?.dispose();
  });
}

/** 持物记录：hand = both 表示双手持握（对象仍挂主手） */
export interface PropHold {
  hand: 'left' | 'right' | 'both';
  /** 持物姿态 pose id（手臂 + 手指） */
  pose: string;
}

/** v6.2 M3：舞台坐标系的共享道具落点（米制） */
export interface StagePropPlacement {
  /** v6.10：实例键（同一道具可放多件；缺省=资产 id） */
  id: string;
  /** v6.10：资产 id（缺省=id，兼容旧调用） */
  prop?: string;
  /** v6.10：舞台预设下按某个演员席位锚定 */
  seat?: 'left' | 'center' | 'right';
  x: number;
  y: number;
  z: number;
  rotationY: number;
  scale: number;
}

/** 落点对应的资产 id（旧数据没有 prop 字段） */
export function placementPropId(placement: StagePropPlacement): string {
  return placement.prop ?? placement.id;
}

/** 应用落点（缺省落点取 manifest 自身的场景坐标）；对象名用实例键 */
export function applyStagePlacement(
  object: THREE.Object3D,
  id: string,
  spec: PropSpec,
  placement?: StagePropPlacement,
): void {
  const point = placement ?? {
    id,
    x: spec.position?.[0] ?? 0,
    y: spec.position?.[1] ?? 0,
    z: spec.position?.[2] ?? 0,
    rotationY: spec.rotationY ?? 0,
    scale: spec.scale ?? 1,
  };
  object.position.set(point.x, point.y, point.z);
  object.rotation.set(0, point.rotationY, 0);
  object.scale.setScalar(point.scale);
  object.name = `wbfm-prop-${placement?.id ?? id}`;
}
