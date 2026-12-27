import { describe, expect, it } from 'vitest';
import type { ObservationFramePayload } from '../contracts';
import { ENABLED, FG_RECT, FRAME, WORK_AREA, flush, makeScene, setup } from './runtime-fixtures';

describe('observation M5 复核修复回归', () => {
  it('桌宠关闭（onPetClosed）：停定时器、清场景/审计、通知服务端/渲染层失效并保留单个授权快照', async () => {
    const { runtime, monitor, timers, onScene, onInvalidate } = setup();
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    expect(runtime.getScene()).not.toBeNull();
    const status = runtime.onPetClosed();
    expect(status).toMatchObject({ active: false, paused: false, observing: false, audits: [] });
    expect(timers.count()).toBe(0);
    expect(monitor.listeners.size).toBe(0);
    expect(runtime.getScene()).toBeNull();
    expect(onInvalidate).toHaveBeenCalled();
    expect(onScene).toHaveBeenLastCalledWith({ scene: null, trigger: 'cleared' });
    // 重新打开桌宠页再次 arm 可恢复
    expect(runtime.configure(ENABLED).active).toBe(true);
    expect(timers.delays()).toEqual([300_000]);
  });

  it('手动单次在途时定时轮次直接跳过（互斥），不产生第二次采集/分析', async () => {
    const { runtime, timers, capture, analyze } = setup();
    runtime.configure(ENABLED);
    let resolveCapture!: (frame: ObservationFramePayload) => void;
    capture.mockImplementationOnce(() => new Promise((resolve) => { resolveCapture = resolve; }));
    const pending = runtime.runOnce();
    await flush();
    expect(runtime.getStatus().observing).toBe(true);
    timers.fire();
    await flush();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(analyze).not.toHaveBeenCalled();
    resolveCapture(FRAME);
    expect(await pending).toEqual(makeScene());
    expect(analyze).toHaveBeenCalledTimes(1);
    expect(timers.count()).toBe(1);
  });

  it('runOnce 拒绝/敏感时不回传旧场景并清空本地/广播失效', async () => {
    const { runtime, timers, probeForeground, analyze, onScene } = setup();
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    expect(runtime.getScene()).toEqual(makeScene());

    probeForeground.mockResolvedValueOnce({
      processName: 'KeePassXC.exe', rect: FG_RECT, workAreaPhysical: WORK_AREA,
    });
    expect(await runtime.runOnce()).toBeNull();
    expect(runtime.getScene()).toBeNull();
    expect(onScene).toHaveBeenLastCalledWith({ scene: null, trigger: 'cleared' });

    timers.fire();
    await flush();
    expect(runtime.getScene()).toEqual(makeScene());
    analyze.mockResolvedValueOnce({
      ok: true,
      response: {
        status: 'sensitive',
        scene: null,
        audit: {
          at: 1000, provider: 'observation', kind: 'screenshot',
          allowed: true, reason: 'sensitive-scene', result: 'empty',
        },
      },
    });
    expect(await runtime.runOnce()).toBeNull();
    expect(runtime.getScene()).toBeNull();
    expect(onScene).toHaveBeenLastCalledWith({ scene: null, trigger: 'cleared' });
  });

  it('定时轮次命中锁屏等暂停门：清场景/服务端 store/广播失效且记审计', async () => {
    const { runtime, monitor, timers, onScene, onInvalidate } = setup();
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    const invalidationsBefore = onInvalidate.mock.calls.length;
    monitor.emit('lock-screen');
    timers.fire();
    await flush();
    expect(runtime.getScene()).toBeNull();
    expect(onInvalidate.mock.calls.length).toBe(invalidationsBefore + 1);
    expect(onScene).toHaveBeenLastCalledWith({ scene: null, trigger: 'cleared' });
    expect(runtime.getStatus().audits.at(-1)).toMatchObject({ allowed: false, reason: 'locked' });
  });
});
