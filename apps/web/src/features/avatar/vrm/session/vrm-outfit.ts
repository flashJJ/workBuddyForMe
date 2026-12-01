import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';

/**
 * v6.2 M4：衣橱试点（只替换服装 albedo 贴图，不复制整份 VRM）。
 *
 * 变体贴图由 `scripts/outfit-recolor.mjs --texture-out` 生成（1024px WebP），
 * 运行时按节点名找到服装网格，替换材质 map；切回默认时恢复原贴图。
 */

export type VrmOutfitId = 'xuetuan-night';

export interface VrmOutfitSpec {
  id: VrmOutfitId;
  url: string;
  /** 服装网格节点名（与 recolor 脚本的 node 一致） */
  node: string;
}

export const VRM_OUTFITS: Readonly<Record<VrmOutfitId, VrmOutfitSpec>> = {
  'xuetuan-night': {
    id: 'xuetuan-night',
    url: '/vrm/outfits/xuetuan-night.webp',
    node: 'up',
  },
};

export function outfitSpecFor(id: string | null | undefined): VrmOutfitSpec | null {
  return id && id in VRM_OUTFITS ? VRM_OUTFITS[id as VrmOutfitId] : null;
}

export interface OutfitTextureState {
  cache: Map<string, THREE.Texture>;
  /** 每个网格的原始贴图，用于切回默认服装 */
  originals: Map<THREE.Mesh, THREE.Texture | null>;
}

export function createOutfitState(): OutfitTextureState {
  return { cache: new Map(), originals: new Map() };
}

/** 可注入的贴图加载（单测无需真实网络） */
export type TextureLoaderLike = (url: string, onLoad: (texture: THREE.Texture) => void) => void;

export function applyOutfitTexture(
  vrm: VRM | null,
  id: VrmOutfitId | null,
  state: OutfitTextureState,
  load: TextureLoaderLike,
  /** 异步回调落地前的有效性检查：换装/换模型后丢弃迟到的贴图 */
  isCurrent?: () => boolean,
): void {
  // 热替换模型后，旧模型的网格不应继续留在还原表里（否则一直持有旧 Mesh）
  if (vrm) pruneOriginals(state, vrm);
  const spec = outfitSpecFor(id);
  if (!spec) {
    // 回退默认服装：按记录恢复（此时不依赖节点查找）
    for (const mesh of state.originals.keys()) restore(mesh, state);
    return;
  }
  const meshes = collectOutfitMeshes(vrm, spec.node);
  // 切换变体：先从原贴图开始，避免叠加
  for (const mesh of meshes) restore(mesh, state);
  if (meshes.length === 0) return;

  const cached = state.cache.get(spec.url);
  if (cached) {
    paint(meshes, cached, state);
    return;
  }
  load(spec.url, (texture) => {
    if (isCurrent && !isCurrent()) {
      // 迟到贴图不再落地：切回默认/换模型后不能把旧变体贴回去
      texture.dispose();
      return;
    }
    texture.flipY = false;
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.needsUpdate = true;
    state.cache.set(spec.url, texture);
    paint(meshes, texture, state);
  });
}

function isDescendant(node: THREE.Object3D, root: THREE.Object3D): boolean {
  for (let current: THREE.Object3D | null = node; current; current = current.parent) {
    if (current === root) return true;
  }
  return false;
}

function pruneOriginals(state: OutfitTextureState, vrm: VRM): void {
  for (const mesh of [...state.originals.keys()]) {
    if (!isDescendant(mesh, vrm.scene)) state.originals.delete(mesh);
  }
}

function collectOutfitMeshes(vrm: VRM | null, node: string | undefined): THREE.Mesh[] {
  if (!vrm || !node) return [];
  const target = vrm.scene.getObjectByName(node) as THREE.Mesh | undefined;
  return target && (target as unknown as { isMesh?: boolean }).isMesh ? [target] : [];
}

function restore(mesh: THREE.Mesh, state: OutfitTextureState): void {
  if (!state.originals.has(mesh)) return;
  const material = mesh.material as THREE.MeshStandardMaterial;
  material.map = state.originals.get(mesh) ?? null;
  material.needsUpdate = true;
}

function paint(meshes: THREE.Mesh[], texture: THREE.Texture, state: OutfitTextureState): void {
  for (const mesh of meshes) {
    const material = mesh.material as THREE.MeshStandardMaterial;
    if (!state.originals.has(mesh)) state.originals.set(mesh, material.map ?? null);
    material.map = texture;
    material.needsUpdate = true;
  }
}

export interface VrmOutfitRuntime {
  /** 模型就绪/热替换后套用当前衣橱 */
  apply(vrm: VRM | null): void;
  /** 切换衣橱（null 恢复默认服装） */
  set(id: VrmOutfitId | null): void;
  dispose(): void;
}

/** 会话级衣橱运行时：缓存贴图、记录原贴图，换模型后重新应用 */
export function createVrmOutfitRuntime(): VrmOutfitRuntime {
  const state = createOutfitState();
  let current: VrmOutfitId | null = null;
  let active: VRM | null = null;
  /** 每次应用/切换自增：异步贴图只在仍是最新请求时落地 */
  let seq = 0;
  const apply = () => {
    const request = ++seq;
    const model = active;
    applyOutfitTexture(
      model,
      current,
      state,
      (url, onLoad) => {
        new THREE.TextureLoader().load(url, onLoad);
      },
      () => request === seq && active === model,
    );
  };
  return {
    apply: (vrm) => {
      active = vrm;
      apply();
    },
    set: (id) => {
      current = id;
      apply();
    },
    dispose: () => {
      seq += 1;
      for (const texture of state.cache.values()) texture.dispose();
      state.cache.clear();
      state.originals.clear();
    },
  };
}
