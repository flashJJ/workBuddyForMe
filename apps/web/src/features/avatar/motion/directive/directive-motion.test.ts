import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import type { VRM } from '@pixiv/three-vrm';
import { projectUnifiedMotionCatalog, type UnifiedMotionCatalog } from '../catalog';
import { resolvePlayableEntry, createDirectiveMotionLoader } from './directive-motion';

vi.mock('@pixiv/three-vrm-animation', () => ({
  createVRMAnimationClip: () => new THREE.AnimationClip('vrma-clip', 1, []),
  VRMAnimationLoaderPlugin: class VRMAnimationLoaderPlugin {},
}));

const checksum = 'a'.repeat(64);

function catalog(
  patch: Record<string, unknown> = {},
  rowPatch: Record<string, unknown> = {},
): UnifiedMotionCatalog {
  return projectUnifiedMotionCatalog({
    motions: [],
    motionAssets: [{
      id: 'row-wave',
      canonicalId: 'vrma:wave',
      fileRef: 'wave.vrma',
      checksum,
      createdAt: '2026-01-01T00:00:00.000Z',
      ...rowPatch,
      performance: {
        sourceKind: 'vrma',
        usage: 'story',
        distribution: 'local-trial',
        license: { id: 'CC0', commercial: 'yes', modification: 'yes', redistribution: 'yes' },
        durationMs: 1000,
        rigCompatibility: { vrm0: 'unknown', vrm1: 'dynamic-passed', live2d: 'unknown' },
        loopQuality: 'not-applicable',
        access: ['preview', 'story'],
        reviewStatus: 'dynamic-passed',
        ...patch,
      },
    }],
    rig: 'vrm1',
  });
}

function loaderMock() {
  const loadAsync = vi.fn(async () => ({
    userData: { vrmAnimations: [{}] },
  }));
  return { loader: { loadAsync } as never, loadAsync };
}

describe('vrma directive 引用与准入', () => {
  it('接受 vrma: 与旧 motion:<fileRef>，普通 motion ID 不走按需加载', () => {
    expect(resolvePlayableEntry(catalog(), 'vrma:wave', 'vrm1')).toMatchObject({ ok: true });
    expect(resolvePlayableEntry(catalog(), 'motion:wave.vrma', 'vrm1')).toMatchObject({ ok: true });
    expect(resolvePlayableEntry(catalog(), 'motion.wave', 'vrm1')).toMatchObject({
      ok: false, reason: 'unknown-reference',
    });
  });

  it('preview 用途按 preview 门放行 load-passed 预览资产，不冒用 story 门', () => {
    const previewOnly = catalog({
      usage: 'gesture', reviewStatus: 'load-passed', access: ['preview'],
      rigCompatibility: { vrm0: 'unknown', vrm1: 'load-passed', live2d: 'unknown' },
    });
    expect(resolvePlayableEntry(previewOnly, 'vrma:wave', 'vrm1', 'preview'))
      .toMatchObject({ ok: true });
    expect(resolvePlayableEntry(previewOnly, 'vrma:wave', 'vrm1', 'story'))
      .toMatchObject({ ok: false, reason: 'review-required' });
    expect(resolvePlayableEntry(catalog({ access: ['story'] }), 'vrma:wave', 'vrm1', 'preview'))
      .toMatchObject({ ok: false, reason: 'review-required' });
  });

  it('未过 story 门、未知/不兼容 rig、缺失 ID 均拒绝', () => {
    expect(resolvePlayableEntry(catalog({ access: ['preview'] }), 'vrma:wave', 'vrm1'))
      .toMatchObject({ ok: false, reason: 'review-required' });
    expect(resolvePlayableEntry(catalog({
      license: { id: 'CC-BY-NC', commercial: 'no', modification: 'yes', redistribution: 'yes' },
    }), 'vrma:wave', 'vrm1')).toMatchObject({ ok: false, reason: 'review-required' });
    expect(resolvePlayableEntry(catalog(), 'vrma:wave', 'vrm0'))
      .toMatchObject({ ok: false, reason: 'unsupported-rig' });
    expect(resolvePlayableEntry(catalog(), 'vrma:missing', 'vrm1'))
      .toMatchObject({ ok: false, reason: 'ambiguous-reference' });
    expect(resolvePlayableEntry(catalog(), 'vrma:wave', 'live2d'))
      .toMatchObject({ ok: false, reason: 'unsupported-rig' });
  });
});

describe('createDirectiveMotionLoader', () => {
  it('同一 ID 合并加载并缓存；目录拒绝的 ID 不读文件', async () => {
    const { loader, loadAsync } = loaderMock();
    const vrm = {} as VRM;
    const create = createDirectiveMotionLoader({
      loader, getVrm: () => vrm, getRig: () => 'vrm1', fetchCatalog: async () => catalog(),
    });
    const [first, second] = await Promise.all([create.load('vrma:wave'), create.load('vrma:wave')]);
    expect(first.ok).toBe(true);
    expect(second.ok).toBe(true);
    expect(loadAsync).toHaveBeenCalledTimes(1);
    expect(create.size()).toBe(1);

    const missing = await create.load('vrma:missing');
    expect(missing).toMatchObject({ ok: false, reason: 'ambiguous-reference' });
    expect(loadAsync).toHaveBeenCalledTimes(1);
  });

  it('缓存上限 4；目录删除后即使同 ID 有缓存也拒绝且不读文件', async () => {
    const { loader, loadAsync } = loaderMock();
    const vrm = {} as VRM;
    let currentCatalog = catalog();
    const now = vi.fn(() => 0);
    const create = createDirectiveMotionLoader({
      loader, getVrm: () => vrm, getRig: () => 'vrm1',
      fetchCatalog: async () => currentCatalog, now,
    });
    for (let i = 0; i < 5; i += 1) {
      currentCatalog = catalog({}, { id: `row-a${i}`, canonicalId: `vrma:a${i}` });
      await create.load(`vrma:a${i}`);
      now.mockReturnValue(i + 1);
    }
    expect(create.size()).toBe(4);
    currentCatalog = { ...currentCatalog, entries: [] };
    await expect(create.load('vrma:a4')).resolves.toMatchObject({
      ok: false, reason: 'ambiguous-reference',
    });
    expect(create.size()).toBe(3);
    expect(loadAsync).toHaveBeenCalledTimes(5);
  });

  it('文件加载失败不写缓存；同一 ID 的并发失败合并，结束后可重试', async () => {
    const { loader, loadAsync } = loaderMock();
    loadAsync.mockRejectedValueOnce(new Error('404'));
    const vrm = {} as VRM;
    const create = createDirectiveMotionLoader({
      loader, getVrm: () => vrm, getRig: () => 'vrm1',
      fetchCatalog: async () => catalog(),
    });
    await expect(create.load('vrma:wave')).resolves.toMatchObject({
      ok: false, reason: 'load-failed',
    });
    expect(create.size()).toBe(0);
    await create.load('vrma:wave');
    expect(loadAsync).toHaveBeenCalledTimes(2);
  });

  it('目录请求期间换 VRM：不命中旧实例缓存', async () => {
    const { loader } = loaderMock();
    const first = {} as VRM;
    const second = {} as VRM;
    let current = first;
    let release!: (value: UnifiedMotionCatalog) => void;
    const gate = new Promise<UnifiedMotionCatalog>((resolve) => { release = resolve; });
    const create = createDirectiveMotionLoader({
      loader, getVrm: () => current, getRig: () => 'vrm1',
      fetchCatalog: () => gate,
    });
    const pending = create.load('vrma:wave');
    current = second;
    release(catalog());
    await expect(pending).resolves.toMatchObject({ ok: false, reason: 'unsupported-rig' });
    expect(create.size()).toBe(0);
  });

  it('共享同 ID pending 时，单个调用 abort 不影响另一个；取消结果不播放由 player 保证', async () => {
    const { loader } = loaderMock();
    const vrm = {} as VRM;
    let releaseCatalog!: (value: UnifiedMotionCatalog) => void;
    const catalogGate = new Promise<UnifiedMotionCatalog>((resolve) => { releaseCatalog = resolve; });
    const create = createDirectiveMotionLoader({
      loader, getVrm: () => vrm, getRig: () => 'vrm1',
      fetchCatalog: () => catalogGate,
    });
    const controller = new AbortController();
    const cancelled = create.load('vrma:wave', controller.signal);
    const active = create.load('vrma:wave');
    controller.abort();
    releaseCatalog(catalog());
    await expect(cancelled).resolves.toMatchObject({ ok: false, reason: 'cancelled' });
    await expect(active).resolves.toMatchObject({ ok: true });

    const secondController = new AbortController();
    const first = create.load('vrma:wave');
    const second = create.load('vrma:wave', secondController.signal);
    secondController.abort();
    await expect(second).resolves.toMatchObject({ ok: false, reason: 'cancelled' });
    await expect(first).resolves.toMatchObject({ ok: true });
  });

  it('所有共享调用在文件返回前 abort：结果可供迟到 await，但不写缓存', async () => {
    const { loader, loadAsync } = loaderMock();
    type LoadedVrma = { userData: { vrmAnimations: object[] } };
    let releaseFile!: (value: LoadedVrma) => void;
    loadAsync.mockImplementation(() => new Promise<LoadedVrma>((resolve) => { releaseFile = resolve; }));
    const vrm = {} as VRM;
    const create = createDirectiveMotionLoader({
      loader, getVrm: () => vrm, getRig: () => 'vrm1',
      fetchCatalog: async () => catalog(),
    });
    const controller = new AbortController();
    const pending = create.load('vrma:wave', controller.signal);
    await vi.waitFor(() => expect(loadAsync).toHaveBeenCalledTimes(1));
    controller.abort();
    releaseFile({ userData: { vrmAnimations: [{}] } });
    await expect(pending).resolves.toMatchObject({ ok: false, reason: 'cancelled' });
    expect(create.size()).toBe(0);
  });

  it('不同 purpose 的在途加载不共享：preview 结果不能绕过 story 门', async () => {
    const { loader } = loaderMock();
    const vrm = {} as VRM;
    let releaseCatalog!: (value: UnifiedMotionCatalog) => void;
    const catalogGate = new Promise<UnifiedMotionCatalog>((resolve) => { releaseCatalog = resolve; });
    const create = createDirectiveMotionLoader({
      loader, getVrm: () => vrm, getRig: () => 'vrm1', fetchCatalog: () => catalogGate,
    });
    const preview = create.load('vrma:wave', undefined, 'preview');
    const story = create.load('vrma:wave', undefined, 'story');
    releaseCatalog(catalog({
      usage: 'gesture', reviewStatus: 'load-passed', access: ['preview'],
      rigCompatibility: { vrm0: 'unknown', vrm1: 'load-passed', live2d: 'unknown' },
    }));
    await expect(preview).resolves.toMatchObject({ ok: true });
    await expect(story).resolves.toMatchObject({ ok: false, reason: 'review-required' });
  });

  it('加载期间换 VRM：丢弃旧 clip，不写缓存', async () => {
    const { loader } = loaderMock();
    const firstVrm = {} as VRM;
    const secondVrm = {} as VRM;
    let current = firstVrm;
    const create = createDirectiveMotionLoader({
      loader,
      getVrm: () => current,
      getRig: () => 'vrm1',
      fetchCatalog: async () => catalog(),
    });
    const pending = create.load('vrma:wave');
    current = secondVrm;
    const result = await pending;
    expect(result).toMatchObject({ ok: false, reason: 'unsupported-rig' });
    expect(create.size()).toBe(0);
  });

  it('文件加载中所有调用取消：立即 abort 传输并返回 cancelled，随后可重试', async () => {
    const vrm = {} as VRM;
    let observedSignal: AbortSignal | undefined;
    const loadGltf = vi.fn<(_url: string, signal: AbortSignal) => Promise<unknown>>((_url, signal) => new Promise((_resolve, reject) => {
      observedSignal = signal;
      signal.addEventListener('abort', () => reject(new Error('aborted')), { once: true });
    }));
    const create = createDirectiveMotionLoader({
      loader: loaderMock().loader, getVrm: () => vrm, getRig: () => 'vrm1',
      fetchCatalog: async () => catalog(), loadGltf,
    });
    const controller = new AbortController();
    const pending = create.load('vrma:wave', controller.signal);
    await vi.waitFor(() => expect(loadGltf).toHaveBeenCalledTimes(1));
    controller.abort();
    await expect(pending).resolves.toMatchObject({ ok: false, reason: 'cancelled' });
    expect(observedSignal?.aborted).toBe(true);
    expect(create.size()).toBe(0);

    loadGltf.mockResolvedValueOnce({ userData: { vrmAnimations: [{}] } });
    await expect(create.load('vrma:wave')).resolves.toMatchObject({ ok: true });
  });
});
