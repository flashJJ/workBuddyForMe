import { describe, expect, it } from 'vitest';
import {
  ENABLED,
  FRAME,
  flush,
  setup,
} from './runtime-fixtures';

describe('observation runtime（单次失败清旧场景 / 在途单飞）', () => {
  it('单次入口采集/分析失败时清掉旧场景并广播失效，避免旧摘要继续被对话引用', async () => {
    const { runtime, timers, capture, analyze, onScene, onInvalidate } = setup();
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    expect(runtime.getScene()).not.toBeNull();
    const invalidations = onInvalidate.mock.calls.length;
    capture.mockRejectedValueOnce(new Error('permission denied'));
    expect(await runtime.runOnce()).toBeNull();
    expect(runtime.getScene()).toBeNull();
    expect(onInvalidate.mock.calls.length).toBe(invalidations + 1);
    expect(onScene).toHaveBeenLastCalledWith({ scene: null, trigger: 'cleared' });

    timers.fire();
    await flush();
    expect(runtime.getScene()).not.toBeNull();
    analyze.mockResolvedValueOnce({ ok: false, reason: 'channel-unavailable' });
    expect(await runtime.runOnce()).toBeNull();
    expect(runtime.getScene()).toBeNull();
  });

  it('clear/rearm 后旧轮次仍在途时 runOnce 不并发采集', async () => {
    const { runtime, timers, capture, analyze } = setup();
    runtime.configure(ENABLED);
    let resolveCapture!: (frame: typeof FRAME) => void;
    capture.mockImplementationOnce(() => new Promise((resolve) => { resolveCapture = resolve; }));
    timers.fire();
    await flush();
    expect(capture).toHaveBeenCalledTimes(1);
    runtime.clear();
    expect(await runtime.runOnce()).toBeNull();
    expect(capture).toHaveBeenCalledTimes(1);
    resolveCapture(FRAME);
    await flush();
    expect(analyze).not.toHaveBeenCalled();
  });
});
