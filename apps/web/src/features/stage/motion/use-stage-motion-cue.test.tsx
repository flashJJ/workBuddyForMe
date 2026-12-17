// @vitest-environment jsdom
import { renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { useStageMotionCue } from './use-stage-motion-cue';

function setup(hand: { hand: 'right' } | null = null) {
  const playVrmaDirective = vi.fn(async (
    _id: string, _key: string, _options?: { signal?: AbortSignal },
  ) => ({ ok: true as const }));
  const stopVrmaDirective = vi.fn(() => true);
  const controller = {
    playVrmaDirective, stopVrmaDirective, getHandProp: () => hand,
  };
  const controllerRef = { current: controller as never };
  const cue = { kind: 'vrma' as const, id: 'vrma:wave', fadeMs: 120, loop: true };
  const hook = renderHook(({ cueKey, active = true }: { cueKey: number; active?: boolean }) => useStageMotionCue({
    enabled: true, slot: 'center', cue: active ? cue : null, cueKey, controllerRef,
  }), { initialProps: { cueKey: 1, active: true } });
  return { ...hook, playVrmaDirective, stopVrmaDirective, controllerRef };
}

describe('useStageMotionCue VRMA ownership', () => {
  it('按当前 cue 发起播放；换 cueKey 先 abort/stop 旧 requestKey', () => {
    const { rerender, playVrmaDirective, stopVrmaDirective } = setup();
    const firstKey = playVrmaDirective.mock.calls[0]![1];
    const firstSignal = playVrmaDirective.mock.calls[0]![2]?.signal;
    rerender({ cueKey: 2, active: true });
    const secondKey = playVrmaDirective.mock.calls[1]![1];
    expect(firstKey).not.toBe(secondKey);
    expect(firstSignal?.aborted).toBe(true);
    expect(stopVrmaDirective).toHaveBeenCalledWith(firstKey);
    expect(stopVrmaDirective).not.toHaveBeenCalledWith(secondKey);
  });

  it('收场清空 cue 但保留 key 时也停止循环请求', () => {
    const { rerender, playVrmaDirective, stopVrmaDirective } = setup();
    const key = playVrmaDirective.mock.calls[0]![1];
    rerender({ cueKey: 1, active: false });
    expect(stopVrmaDirective).toHaveBeenCalledExactlyOnceWith(key);
  });

  it('卸载只取消自己的 requestKey', () => {
    const { unmount, playVrmaDirective, stopVrmaDirective } = setup();
    const key = playVrmaDirective.mock.calls[0]![1];
    unmount();
    expect(stopVrmaDirective).toHaveBeenCalledExactlyOnceWith(key);
  });

  it('持物时仍提交 VRMA（帧运行时 BoneMask 裁剪），不等待持物消失', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const { playVrmaDirective, stopVrmaDirective } = setup({ hand: 'right' });
    expect(playVrmaDirective).toHaveBeenCalledTimes(1);
    expect(playVrmaDirective.mock.calls[0]![0]).toBe('vrma:wave');
    expect(playVrmaDirective.mock.calls[0]![2]?.signal?.aborted).toBe(false);
    expect(stopVrmaDirective).not.toHaveBeenCalled();
    expect(warn).not.toHaveBeenCalled();
    warn.mockRestore();
  });

  it('VRMA 带 direction 时警告忽略且不伪造变体 ID；procedural cue 走 motion 槽并透传 direction', () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {});
    const playVrmaDirective = vi.fn(async () => ({ ok: true as const }));
    const playScriptMotion = vi.fn(() => true);
    const controllerRef = {
      current: { playVrmaDirective, playScriptMotion, getHandProp: () => null } as never,
    };
    type TestCue = typeof vrmaCue | { kind: 'motion'; id: string; fadeMs?: number; direction?: 'left' };
    const vrmaCue = { kind: 'vrma' as const, id: 'vrma:stage-wave', fadeMs: 120, direction: 'left' as const };
    const hook = renderHook(({ cue, cueKey }: { cue: TestCue; cueKey: number }) => (
      useStageMotionCue({ enabled: true, slot: 'center', cue, cueKey, controllerRef })
    ), { initialProps: { cue: vrmaCue as TestCue, cueKey: 1 } });
    expect(playVrmaDirective).toHaveBeenCalledWith(
      'vrma:stage-wave', expect.any(String), expect.objectContaining({ fadeMs: 120 }),
    );
    expect(warn).toHaveBeenCalledWith(
      '[StageActor] VRMA 暂无 direction 变体，已忽略方向:', 'vrma:stage-wave', 'left',
    );
    hook.rerender({ cue: { kind: 'motion', id: 'motion.clap', fadeMs: 90, direction: 'left' }, cueKey: 2 });
    expect(playScriptMotion).toHaveBeenCalledWith('motion.clap', { fadeMs: 90, direction: 'left' });
    warn.mockRestore();
  });
});
