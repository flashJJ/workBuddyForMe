import type * as THREE from 'three';
import { GLTFLoader } from 'three/examples/jsm/loaders/GLTFLoader.js';
import { createVRMAnimationClip, VRMAnimationLoaderPlugin } from '@pixiv/three-vrm-animation';
import type { VRM } from '@pixiv/three-vrm';
import { apiGet, getManagedToken } from '@/lib/api/client';
import { buildMotionId, isVrmaMotionReference } from '@wbfm/shared/schemas';
import { bundledMotionPublicUrl, isBundledMotionFileRef } from '../builtin-booth';
import {
  evaluateAccess,
  resolveCatalogReference,
  type MotionDraft,
  type UnifiedMotionCatalog,
  type UnifiedMotionCatalogEntry,
} from '../catalog';

export const DIRECTIVE_CLIP_CACHE_LIMIT = 4;

export type DirectiveMotionFailure =
  | 'unknown-reference'
  | 'ambiguous-reference'
  | 'metadata-invalid'
  | 'review-required'
  | 'file-missing'
  | 'load-failed'
  | 'cancelled'
  | 'unsupported-rig';

export type DirectiveMotionResult =
  | { ok: true; entry: UnifiedMotionCatalogEntry; clip: THREE.AnimationClip }
  | { ok: false; reason: DirectiveMotionFailure; detail: string };

interface CatalogResponse {
  catalog: UnifiedMotionCatalog;
}

interface CacheEntry {
  entry: UnifiedMotionCatalogEntry;
  clip: THREE.AnimationClip;
  vrm: VRM;
  rig: 'vrm0' | 'vrm1' | 'live2d';
  lastUsed: number;
}

/** 按需 VRMA 必须显式注册扩展；普通 GLTFLoader 不会填充 userData.vrmAnimations。 */
export function createVrmaGltfLoader(): GLTFLoader {
  const loader = new GLTFLoader();
  loader.register((parser) => new VRMAnimationLoaderPlugin(parser));
  return loader;
}

export function directiveMotionUrl(fileRef: string): string {
  // v7.71 U3-4：随安装包分发的 BOOTH 内置文件直接走 Next public 静态路径
  if (isBundledMotionFileRef(fileRef)) return bundledMotionPublicUrl(fileRef);
  const token = getManagedToken();
  const query = token ? `?token=${encodeURIComponent(token)}` : '';
  return `/api/motions/${encodeURIComponent(fileRef)}/file${query}`;
}

/**
 * 显式剧情调用默认要求 story 门通过；preview 仅用于动作库试播，按 preview 门单独判定，
 * preview 可用不代表可进入剧情或待机池。rig 由调用方按当前实际实例提供。
 */
export function resolvePlayableEntry(
  catalog: UnifiedMotionCatalog,
  id: string,
  rig: 'vrm0' | 'vrm1' | 'live2d',
  purpose: 'story' | 'preview' = 'story',
): { ok: true; entry: UnifiedMotionCatalogEntry } | { ok: false; reason: DirectiveMotionFailure; detail: string } {
  const legacyFileRef = id.startsWith('motion:') ? id.slice('motion:'.length).trim() : '';
  if (!isVrmaMotionReference(id) && !legacyFileRef) {
    return { ok: false, reason: 'unknown-reference', detail: '不是 vrma:/motion: 显式动作引用' };
  }
  const entry = resolveCatalogReference(catalog, legacyFileRef ? buildMotionId(legacyFileRef) : id);
  if (!entry) {
    return { ok: false, reason: 'ambiguous-reference', detail: `动作引用不存在或存在歧义：${id}` };
  }
  if (!entry.fileRef) {
    return { ok: false, reason: 'file-missing', detail: `动作缺少 fileRef：${id}` };
  }
  if (entry.sourceKind !== 'vrma') {
    return { ok: false, reason: 'unsupported-rig', detail: '该引用不是 VRMA 资产' };
  }
  if (!entry.metadataValid || entry.issues.includes('identity-conflict')) {
    return { ok: false, reason: 'metadata-invalid', detail: '动作元数据无效或身份冲突' };
  }
  if (rig === 'live2d') {
    return { ok: false, reason: 'unsupported-rig', detail: `Live2D 不支持 VRMA：${id}` };
  }
  // 不用生成目录时的 playability：按当前实际 rig 重算 rig/review/usage/access + 许可。
  const gate = evaluateAccess(entry as unknown as MotionDraft, purpose, rig);
  if (!gate.ok) {
    const reason: DirectiveMotionFailure =
      gate.reason === 'rig-incompatible' || gate.reason === 'rig-unknown' ? 'unsupported-rig'
        : gate.reason === 'metadata-conflict' || gate.reason === 'metadata-invalid' ? 'metadata-invalid'
          : 'review-required';
    return { ok: false, reason, detail: `动作未通过 ${purpose} 准入：${gate.reason}` };
  }
  return { ok: true, entry };
}

type GltfLike = { userData: { vrmAnimations?: import('@pixiv/three-vrm-animation').VRMAnimation[] } };

async function loadGltfWithSignal(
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

export function createDirectiveMotionLoader(options: {
  loader: GLTFLoader;
  getVrm: () => VRM | null;
  getRig: () => 'vrm0' | 'vrm1' | 'live2d' | undefined;
  fetchCatalog?: () => Promise<UnifiedMotionCatalog>;
  now?: () => number;
  loadGltf?: (url: string, signal: AbortSignal) => Promise<unknown>;
}) {
  const cache = new Map<string, CacheEntry>();
  const pending = new Map<string, Promise<DirectiveMotionResult>>();
  const controllers = new Map<string, AbortController>();
  const waiters = new Map<string, Set<{ signal?: AbortSignal; onAbort?: () => void }>>();
  const fetchCatalog = options.fetchCatalog ?? (async () =>
    (await apiGet<CatalogResponse>('/api/motions/catalog')).catalog);
  const now = options.now ?? Date.now;

  async function load(
    id: string,
    signal?: AbortSignal,
    purpose: 'story' | 'preview' = 'story',
  ): Promise<DirectiveMotionResult> {
    if (signal?.aborted) {
      return { ok: false, reason: 'cancelled', detail: '表演已取消' };
    }
    // 不同目的不共享在途任务：避免 preview 结果绕过 story 门返回给剧情调用。
    const key = `${purpose}:${id}`;
    const waiter: { signal?: AbortSignal; onAbort?: () => void } = { signal };
    const attachAbort = () => {
      if (!signal) return;
      waiter.onAbort = () => {
        const set = waiters.get(key);
        if (!set || set.size === 0) return;
        if ([...set].every((item) => item.signal?.aborted)) controllers.get(key)?.abort();
      };
      signal.addEventListener('abort', waiter.onAbort, { once: true });
    };
    const existing = pending.get(key);
    if (existing) {
      const signals = waiters.get(key) ?? new Set();
      signals.add(waiter);
      waiters.set(key, signals);
      attachAbort();
      try {
        const result = await existing;
        return signal?.aborted
          ? { ok: false, reason: 'cancelled', detail: '表演已取消' }
          : result;
      } finally {
        releaseWaiter(key, waiter);
      }
    }

    waiters.set(key, new Set([waiter]));
    const controller = new AbortController();
    controllers.set(key, controller);
    attachAbort();
    const task = (async (): Promise<DirectiveMotionResult> => {
      const rig = options.getRig();
      const vrm = options.getVrm();
      if (!rig || !vrm || rig === 'live2d') {
        return { ok: false, reason: 'unsupported-rig', detail: '当前 VRM 实例或 rig 尚未就绪' };
      }
      let catalog: UnifiedMotionCatalog;
      try {
        catalog = await fetchCatalog();
      } catch {
        return { ok: false, reason: 'load-failed', detail: '读取动作目录失败' };
      }
      // 目录请求期间也可能换模型；缓存命中/后续转换都只能服务发起时的实例。
      if (options.getVrm() !== vrm || options.getRig() !== rig) {
        return { ok: false, reason: 'unsupported-rig', detail: '读取目录期间 VRM 实例已变化' };
      }
      const resolved = resolvePlayableEntry(catalog, id, rig, purpose);
      if (!resolved.ok) {
        cache.delete(id);
        return resolved;
      }
      const signature = resolved.entry.checksum ?? resolved.entry.fileRef!;
      const cached = cache.get(id);
      if (cached && cached.vrm === vrm && cached.rig === rig &&
          (cached.entry.checksum ?? cached.entry.fileRef) === signature) {
        cached.lastUsed = now();
        return { ok: true, entry: cached.entry, clip: cached.clip };
      }
      cache.delete(id);
      try {
        const gltf = await loadGltfWithSignal(
          options.loader, directiveMotionUrl(resolved.entry.fileRef!), controller.signal, options.loadGltf,
        );
        const animations = gltf.userData.vrmAnimations;
        const source = animations?.[0];
        if (!source) return { ok: false, reason: 'load-failed', detail: 'VRMA 不含动画数据' };
        const clip = createVRMAnimationClip(source, vrm);
        if (!clip || clip.duration <= 0) {
          return { ok: false, reason: 'load-failed', detail: 'VRMA clip 为空或时长非法' };
        }
        // 加载途中换模型：clip 的骨骼轨道绑定旧 VRM，绝不能放进新实例缓存。
        if (options.getVrm() !== vrm || options.getRig() !== rig) {
          return { ok: false, reason: 'unsupported-rig', detail: '加载期间 VRM 实例已变化' };
        }
        const entry = resolved.entry;
        const hasActiveWaiter = [...(waiters.get(key) ?? [])]
          .some((item) => !item.signal?.aborted);
        if (hasActiveWaiter) {
          cache.set(id, { entry, clip, vrm, rig, lastUsed: now() });
          evict();
        }
        return { ok: true, entry, clip };
      } catch {
        return { ok: false, reason: 'load-failed', detail: 'VRMA 文件加载或转换失败' };
      }
    })();
    pending.set(key, task);
    try {
      const result = await task;
      // pending 可能由未取消的同 ID 调用共享；每个调用都要独立检查自己的 signal。
      if (signal?.aborted) return { ok: false, reason: 'cancelled', detail: '表演已取消' };
      return result;
    } finally {
      releaseWaiter(key, waiter);
      pending.delete(key);
      if (controllers.get(key) === controller) controllers.delete(key);
    }
  }

  function releaseWaiter(id: string, waiter: { signal?: AbortSignal; onAbort?: () => void }): void {
    if (waiter.signal && waiter.onAbort) waiter.signal.removeEventListener('abort', waiter.onAbort);
    const set = waiters.get(id);
    set?.delete(waiter);
    if (!set || set.size === 0) waiters.delete(id);
  }

  function evict(): void {
    while (cache.size > DIRECTIVE_CLIP_CACHE_LIMIT) {
      const oldest = [...cache.entries()].sort((a, b) => a[1].lastUsed - b[1].lastUsed)[0];
      if (oldest) cache.delete(oldest[0]);
    }
  }

  function invalidate(id?: string): void {
    if (id) cache.delete(id);
    else cache.clear();
  }

  return { load, invalidate, size: () => cache.size };
}

export type DirectiveMotionLoader = ReturnType<typeof createDirectiveMotionLoader>;
