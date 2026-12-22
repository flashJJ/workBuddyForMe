import type { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import type * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import type {
  UnifiedMotionCatalog,
  UnifiedMotionCatalogEntry,
} from '../catalog';

export interface CatalogResponse {
  catalog: UnifiedMotionCatalog;
}

export interface CacheEntry {
  entry: UnifiedMotionCatalogEntry;
  clip: THREE.AnimationClip;
  vrm: VRM;
  rig: 'vrm0' | 'vrm1' | 'live2d';
  lastUsed: number;
}

export type GltfLike = { userData: { vrmAnimations?: import('@pixiv/three-vrm-animation').VRMAnimation[] } };

export async function loadGltfWithSignal(
  loader: GLTFLoader,
  url: string,
  signal: AbortSignal,
  override?: (url: string, signal: AbortSignal) => Promise<unknown>,
): Promise<GltfLike> {
  if (override) return await override(url, signal) as GltfLike;
  const parseAsync = (loader as Partial<Pick<GLTFLoader, 'parseAsync'>>).parseAsync;
  if (typeof fetch === 'function' && typeof parseAsync === 'function') {
    const response = await fetch(url, { signal, credentials: 'same-origin' });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const buffer = await response.arrayBuffer();
    if (signal.aborted) throw new DOMException('Aborted', 'AbortError');
    return await parseAsync.call(loader, buffer, '') as GltfLike;
  }
  return await loader.loadAsync(url) as GltfLike;
}
