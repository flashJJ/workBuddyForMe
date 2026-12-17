import { describe, expect, it } from 'vitest';
import type { BoneMask } from '../../../animation/contracts';
import type { VrmAnimationRuntime } from '../../../animation/adapters/vrm';
import { excludeHeldArms } from '../../../animation/frame/regions';
import { SCRIPT_MOTION_MASK, VrmScriptMotionOverlay } from './vrm-script-motion';

interface Applied {
  id: string;
  elapsedMs: number;
  weight: number;
  mask: BoneMask;
}

const DURATION_MS = 1000;

function fakeRuntime(ids: string[] = ['motion.wave']): {
  runtime: VrmAnimationRuntime;
  applied: Applied[];
} {
  const applied: Applied[] = [];
  const get = (id: string) =>
    ids.includes(id) ? { id, durationMs: DURATION_MS, keys: [] } : undefined;
  const runtime = {
    motions: {
      get,
      resolve: (id: string) => get(id),
    },
    applyMotion: (id: string, elapsedMs: number, weight: number, _offset: number, mask: BoneMask) => {
      applied.push({ id, elapsedMs, weight, mask });
      return 1;
    },
  } as unknown as VrmAnimationRuntime;
  return { runtime, applied };
}

describe('VrmScriptMotionOverlay 剧本动作层', () => {
  it('未登记动作返回 false，登记动作可播放并占用独立槽位', () => {
    const { runtime, applied } = fakeRuntime();
    const overlay = new VrmScriptMotionOverlay(runtime);
    expect(overlay.play('motion.none')).toBe(false);
    expect(overlay.play('motion.wave')).toBe(true);
    expect(overlay.active).toBe(true);
    expect(overlay.motionId).toBe('motion.wave');
    overlay.update(100);
    expect(applied).toHaveLength(1);
  });

  it('全身 mask + 按 fadeMs 淡入', () => {
    const { runtime, applied } = fakeRuntime();
    const overlay = new VrmScriptMotionOverlay(runtime);
    overlay.play('motion.wave', { fadeMs: 200 });
    overlay.update(100);
    expect(applied[0]?.weight).toBeCloseTo(0.5, 6);
    expect(applied[0]?.mask.include).toEqual([
      'spine',
      'head',
      'leftArm',
      'rightArm',
      'leftLeg',
      'rightLeg',
    ]);
    overlay.update(100);
    expect(applied[1]?.weight).toBe(1);
  });

  it('非循环动作到时长后淡出并自动释放', () => {
    const { runtime, applied } = fakeRuntime();
    const overlay = new VrmScriptMotionOverlay(runtime);
    overlay.play('motion.wave', { fadeMs: 200 });
    overlay.update(DURATION_MS);
    expect(overlay.active).toBe(true);
    expect(applied[0]?.weight).toBe(1);
    overlay.update(100);
    expect(applied[1]?.weight).toBeCloseTo(0.5, 6);
    overlay.update(100);
    expect(overlay.active).toBe(false);
    const count = applied.length;
    overlay.update(100);
    expect(applied).toHaveLength(count);
  });

  it('v6.0：按方向解析变体，缺向回退基础动作；stop 接受请求 id', () => {
    const base = { id: 'motion.point', durationMs: DURATION_MS, keys: [], directions: { right: 'motion.point-right' } };
    const variant = { id: 'motion.point-right', durationMs: DURATION_MS, keys: [] };
    const runtime = {
      motions: {
        get: (id: string) => (id === 'motion.point' ? base : id === 'motion.point-right' ? variant : undefined),
        resolve: (id: string, direction?: string) => {
          if (id === 'motion.point-right') return variant;
          if (id !== 'motion.point') return undefined;
          return direction === 'right' ? variant : base;
        },
      },
      applyMotion: () => 1,
    } as unknown as VrmAnimationRuntime;

    const overlay = new VrmScriptMotionOverlay(runtime);
    expect(overlay.play('motion.point', { direction: 'right' })).toBe(true);
    expect(overlay.motionId).toBe('motion.point-right');
    expect(overlay.motionId).not.toBe('motion.point');
    expect(overlay.stop('motion.point')).toBe(true);

    expect(overlay.play('motion.point', { direction: 'left' })).toBe(true);
    expect(overlay.motionId).toBe('motion.point');
  });

  it('B-123：传入裁剪 mask 时持物手不写（prop:hold 优先）', () => {
    const { runtime, applied } = fakeRuntime();
    const overlay = new VrmScriptMotionOverlay(runtime);
    overlay.play('motion.wave');
    overlay.update(100, excludeHeldArms(SCRIPT_MOTION_MASK, 'right'));
    expect(applied[0]?.mask.include).toEqual(['spine', 'head', 'leftArm', 'leftLeg', 'rightLeg']);
  });

  it('playDirective 统一完成回执：非 loop 等自然结束，loop 启动即返回，abort 取消', async () => {
    const { runtime } = fakeRuntime();
    const overlay = new VrmScriptMotionOverlay(runtime);
    const once = overlay.playDirective('motion.wave', { fadeMs: 200, requestKey: 'k-once' });
    expect(overlay.directiveInfo).toEqual({
      key: 'k-once', assetId: 'motion.wave', resolvedId: 'motion.wave',
      loop: false, durationMs: DURATION_MS,
    });
    await expect(Promise.race([once, Promise.resolve('pending')])).resolves.toBe('pending');
    overlay.update(DURATION_MS);
    overlay.update(200);
    await expect(once).resolves.toEqual({
      ok: true, resolvedId: 'motion.wave', durationMs: DURATION_MS, completion: 'completed',
    });
    expect(overlay.directiveInfo).toBeNull();

    await expect(overlay.playDirective('motion.wave', { loop: true }))
      .resolves.toEqual({
        ok: true, resolvedId: 'motion.wave', durationMs: DURATION_MS, completion: 'loop-started',
      });

    const stopping = overlay.playDirective('motion.wave');
    overlay.stop('motion.wave');
    await expect(stopping).resolves.toEqual({
      ok: true, resolvedId: 'motion.wave', durationMs: DURATION_MS, completion: 'stopped',
    });

    const controller = new AbortController();
    const aborting = overlay.playDirective('motion.wave', { signal: controller.signal });
    controller.abort();
    await expect(aborting).resolves.toMatchObject({ ok: false, reason: 'cancelled' });
  });

  it('旧 directive 的 abort 只按 requestKey 停止，不误停同 ID 的新动作', async () => {
    const { runtime } = fakeRuntime();
    const overlay = new VrmScriptMotionOverlay(runtime);
    const firstAbort = new AbortController();
    const first = overlay.playDirective('motion.wave', {
      requestKey: 'k-first', signal: firstAbort.signal,
    });
    const second = overlay.playDirective('motion.wave', { requestKey: 'k-second' });
    firstAbort.abort();
    await expect(first).resolves.toMatchObject({ ok: false, reason: 'cancelled' });
    expect(overlay.directiveInfo?.key).toBe('k-second');
    overlay.update(10_000);
    await expect(second).resolves.toMatchObject({ ok: true, completion: 'completed' });
  });

  it('循环动作不自动释放；stop 只停当前匹配的动作', () => {    const { runtime } = fakeRuntime();
    const overlay = new VrmScriptMotionOverlay(runtime);
    overlay.play('motion.wave', { loop: true });
    overlay.update(DURATION_MS * 3);
    expect(overlay.active).toBe(true);
    expect(overlay.stop('motion.other')).toBe(false);
    expect(overlay.active).toBe(true);
    expect(overlay.stop('motion.wave')).toBe(true);
    expect(overlay.active).toBe(false);
  });
});
