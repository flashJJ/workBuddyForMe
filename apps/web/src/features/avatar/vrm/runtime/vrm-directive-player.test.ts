import { describe, expect, it, vi } from 'vitest';
import * as THREE from 'three';
import { VrmDirectivePlayer } from './vrm-directive-player';

function mixerFake() {
  let settled: ((key: string) => void) | null = null;
  return {
    playDirectiveClip: vi.fn(),
    stopDirectiveClip: vi.fn(() => true),
    onDirectiveSettled: vi.fn((listener: (key: string) => void) => {
      settled = listener;
      return () => { settled = null; };
    }),
    finish: (key: string) => settled?.(key),
  };
}

function loaderFake() {
  return {
    load: vi.fn(async (_id: string, _signal?: AbortSignal) => ({
      ok: true as const,
      entry: {},
      clip: new THREE.AnimationClip('wave', 1, []),
    })),
    invalidate: vi.fn(),
  };
}

describe('VrmDirectivePlayer', () => {
  it('加载期间 abort：不播放并回 cancelled；abort 监听不残留', async () => {
    const mixer = mixerFake();
    const loader = loaderFake();
    const controller = new AbortController();
    loader.load.mockImplementation(async (_id: string, signal?: AbortSignal) => {
      controller.abort();
      expect(signal?.aborted).toBe(true);
      return { ok: true as const, entry: {}, clip: new THREE.AnimationClip('x', 1, []) };
    });
    const player = new VrmDirectivePlayer(mixer as never, () => null, () => 'vrm1', loader as never);
    const result = await player.play('vrma:wave', 'key-1', { signal: controller.signal });
    expect(result).toMatchObject({ ok: false, reason: 'cancelled' });
    expect(mixer.playDirectiveClip).not.toHaveBeenCalled();
    expect(mixer.onDirectiveSettled).not.toHaveBeenCalled();
  });

  it('非 loop 自然 settled 后完成；loop 启动即完成且可精确停止', async () => {
    const mixer = mixerFake();
    const player = new VrmDirectivePlayer(mixer as never, () => null, () => 'vrm1', loaderFake() as never);
    const pending = player.play('vrma:wave', 'key-once');
    await Promise.resolve();
    await Promise.resolve();
    expect(mixer.playDirectiveClip).toHaveBeenCalledTimes(1);
    mixer.finish('other-key');
    expect(mixer.stopDirectiveClip).not.toHaveBeenCalled();
    mixer.finish('key-once');
    await expect(pending).resolves.toEqual({ ok: true });

    await expect(player.play('vrma:wave', 'key-loop', { loop: true }))
      .resolves.toEqual({ ok: true });
    expect(mixer.onDirectiveSettled).toHaveBeenCalledTimes(1);
    player.stop('key-loop');
    expect(mixer.stopDirectiveClip).toHaveBeenCalledWith('key-loop');
  });
});
