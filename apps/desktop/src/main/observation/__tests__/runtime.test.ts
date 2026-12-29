import { describe, expect, it } from 'vitest';
import type { ObservationFramePayload } from '../contracts';
import { normalizeObservationSettings } from '../runtime';
import { ENABLED, FG_RECT, FRAME, WORK_AREA, flush, makeScene, setup } from './runtime-fixtures';

describe('observation/runtime（v7.67 M2 调度与分析回路）', () => {
  it('默认不武装；configure 归一间隔、挂电源监听并按完整间隔调度；同载荷幂等', () => {
    const { runtime, monitor, timers } = setup();
    expect(runtime.getStatus()).toMatchObject({ active: false, paused: false, permission: 'unknown', audits: [] });
    expect(timers.count()).toBe(0);
    const armed = runtime.configure(ENABLED);
    expect(armed.active).toBe(true);
    expect(monitor.listeners.size).toBe(4);
    expect(timers.delays()).toEqual([300_000]);
    runtime.configure(ENABLED);
    expect(timers.delays()).toEqual([300_000]);
    runtime.configure({ ...ENABLED, petObservationIntervalSec: 120 });
    expect(timers.delays()).toEqual([120_000]);
    expect(normalizeObservationSettings({ enabled: true, intervalSec: 5, screenshot: 1 })).toEqual({
      enabled: true,
      petObservationIntervalSec: 300,
      petObservationScreenshot: false,
      petCloudVision: false,
      privacy: false,
    });
  });

  it('定时轮次：探针→授权→采集→分析→场景摘要与审计；成功后保持间隔', async () => {
    const { runtime, timers, probeForeground, capture, analyze } = setup();
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    expect(probeForeground).toHaveBeenCalledTimes(1);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(analyze).toHaveBeenCalledTimes(1);
    const payload = analyze.mock.calls[0]![0];
    expect(payload.mode).toBe('scheduled');
    expect(payload.frame).toEqual(FRAME);
    expect(payload.settings).toEqual({
      petObservationEnabled: true,
      petObservationIntervalSec: 300,
      petObservationScreenshot: true,
      petCloudVision: false,
    });
    expect(payload.fallback).toEqual({ source: 'metadata', appLabel: 'code' });
    expect(runtime.getScene()).toEqual(makeScene());
    expect(runtime.getStatus()).toMatchObject({ permission: 'granted', active: true });
    expect(runtime.getStatus().audits).toEqual([{
      at: 1000, kind: 'screenshot', allowed: true, reason: 'scheduled', result: 'success',
    }]);
    expect(timers.delays()).toEqual([300_000]);
  });

  it('敏感应用与锁屏拒绝采集（不进入 capture/analyze）并记审计，不触发失败退避', async () => {
    const { runtime, monitor, timers, probeForeground, capture, analyze } = setup();
    probeForeground.mockResolvedValueOnce({ processName: 'KeePassXC.exe', rect: FG_RECT, workAreaPhysical: WORK_AREA });
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    expect(capture).not.toHaveBeenCalled();
    expect(analyze).not.toHaveBeenCalled();
    expect(runtime.getStatus().audits.at(-1)).toMatchObject({
      allowed: false, reason: 'sensitive-app', result: 'unavailable',
    });
    expect(timers.delays()).toEqual([300_000]);

    monitor.emit('lock-screen');
    timers.fire();
    await flush();
    expect(capture).not.toHaveBeenCalled();
    expect(runtime.getStatus().audits.at(-1)).toMatchObject({ allowed: false, reason: 'locked' });
    expect(timers.delays()).toEqual([300_000]);

    monitor.emit('unlock-screen');
    timers.fire();
    await flush();
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('前台探针缺失：定时轮次保守跳过并记 foreground-unavailable；空闲 ≥5 分钟静默跳过', async () => {
    const { runtime, monitor, timers, probeForeground, capture, analyze } = setup();
    probeForeground.mockResolvedValueOnce(null);
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    expect(capture).not.toHaveBeenCalled();
    expect(analyze).not.toHaveBeenCalled();
    expect(runtime.getStatus().audits.at(-1)).toMatchObject({
      allowed: true, reason: 'foreground-unavailable', result: 'unavailable',
    });
    expect(timers.delays()).toEqual([300_000]);

    monitor.idle = 300;
    timers.fire();
    await flush();
    expect(probeForeground).toHaveBeenCalledTimes(1);
    expect(capture).not.toHaveBeenCalled();
    expect(runtime.getStatus().audits).toHaveLength(1);
    expect(timers.delays()).toEqual([300_000]);
  });

  it('空闲跳过发生在观测态之前：不广播 observing=true，避免轻指示每轮闪烁', async () => {
    const { runtime, monitor, timers, onStatus } = setup();
    runtime.configure(ENABLED);
    onStatus.mockClear();
    monitor.idle = 300;
    timers.fire();
    await flush();
    expect(runtime.getStatus().observing).toBe(false);
    expect(onStatus).not.toHaveBeenCalled();
  });

  it('隐私等授权拒绝跳过也发生在观测态之前：不广播 observing=true', async () => {
    const { runtime, timers, onStatus, capture } = setup();
    runtime.configure({ ...ENABLED, privacy: true });
    onStatus.mockClear();
    timers.fire();
    await flush();
    expect(capture).not.toHaveBeenCalled();
    expect(runtime.getStatus().observing).toBe(false);
    expect(onStatus).not.toHaveBeenCalled();
    expect(runtime.getStatus().audits.at(-1)).toMatchObject({ allowed: false, reason: 'privacy' });
  });

  it('关闭状态点暂停后再启用不残留 userPaused；已启用时暂停改间隔仍保持暂停', async () => {
    const { runtime, timers, capture, analyze } = setup();
    runtime.pause();
    expect(runtime.getStatus()).toMatchObject({ paused: true, active: false });
    const enabled = runtime.configure(ENABLED);
    expect(enabled).toMatchObject({ paused: false, active: true });
    timers.fire();
    await flush();
    expect(capture).toHaveBeenCalledTimes(1);
    expect(analyze).toHaveBeenCalledTimes(1);

    runtime.pause();
    const changed = runtime.configure({ ...ENABLED, petObservationIntervalSec: 120 });
    expect(changed).toMatchObject({ paused: true, active: false });
    timers.fire();
    await flush();
    expect(capture).toHaveBeenCalledTimes(1);
  });

  it('单次分析失败但有降级兜底场景时 runOnce 返回本次新场景，与广播一致', async () => {
    const { runtime, analyze, onScene } = setup();
    // 主进程已保存截图授权快照（v7.70：单次入口快照只能收紧，不能凭空放宽）
    runtime.configure({ ...ENABLED, enabled: false });
    const fallback = { ...makeScene('前台应用：code'), salience: 'low' as const };
    analyze.mockResolvedValueOnce({
      ok: true,
      response: {
        status: 'degraded',
        scene: fallback,
        audit: {
          at: 1000, provider: 'observation', kind: 'screenshot',
          allowed: true, reason: 'analysis-timeout', result: 'unavailable',
        },
      },
    });
    const result = await runtime.runOnce({
      enabled: true, petObservationIntervalSec: 300, petObservationScreenshot: true,
      petCloudVision: false, privacy: false,
    });
    expect(result).toEqual(fallback);
    expect(onScene).toHaveBeenCalledWith({ scene: fallback, trigger: 'user_once' });
  });

  it('暂停：清定时器/场景/审计并丢在途结果；恢复从完整间隔开始不立即补跑', async () => {
    const { runtime, monitor, timers, capture, analyze } = setup();
    let resolveCapture!: (frame: ObservationFramePayload) => void;
    capture.mockImplementationOnce(() => new Promise((resolve) => {
      resolveCapture = resolve;
    }));
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    expect(capture).toHaveBeenCalledTimes(1);
    const paused = runtime.pause();
    expect(paused).toMatchObject({ paused: true, active: false, audits: [] });
    expect(timers.count()).toBe(0);
    expect(monitor.listeners.size).toBe(0);
    expect(runtime.getScene()).toBeNull();
    resolveCapture(FRAME);
    await flush();
    expect(analyze).not.toHaveBeenCalled();
    expect(runtime.getStatus().audits).toEqual([]);

    const resumed = runtime.resume();
    expect(resumed).toMatchObject({ paused: false, active: true });
    expect(timers.delays()).toEqual([300_000]);
    expect(capture).toHaveBeenCalledTimes(1);
    expect(monitor.listeners.size).toBe(4);
  });

  it('采集权限拒绝：记录 permission-denied 并进入 2× 退避；成功后清零回正常间隔', async () => {
    const { runtime, timers, capture } = setup();
    capture.mockRejectedValueOnce(new Error('Screen capture permission denied'));
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    expect(runtime.getStatus().permission).toBe('denied');
    expect(runtime.getStatus().audits.at(-1)).toMatchObject({
      allowed: true, reason: 'permission-denied', result: 'unavailable',
    });
    expect(timers.delays()).toEqual([600_000]);
    timers.fire();
    await flush();
    expect(runtime.getStatus().permission).toBe('granted');
    expect(timers.delays()).toEqual([300_000]);
    expect(runtime.getScene()).toEqual(makeScene());
  });

  it('关闭开关/清除：停定时器、清场景与审计、拆电源监听', async () => {
    const { runtime, monitor, timers } = setup();
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    expect(runtime.getScene()).not.toBeNull();
    const cleared = runtime.clear();
    expect(cleared.audits).toEqual([]);
    expect(runtime.getScene()).toBeNull();
    expect(timers.delays()).toEqual([300_000]);

    timers.fire();
    await flush();
    const disabled = runtime.configure({ ...ENABLED, enabled: false });
    expect(disabled).toMatchObject({ active: false, paused: false, audits: [] });
    expect(timers.count()).toBe(0);
    expect(monitor.listeners.size).toBe(0);
    expect(runtime.getScene()).toBeNull();
  });

  it('定时成功广播场景事件（含 trigger）；暂停/清除/关闭/停止调用服务端短 TTL 清理', async () => {
    const { runtime, timers, onScene, onInvalidate } = setup();
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    expect(onScene).toHaveBeenCalledWith({ scene: makeScene(), trigger: 'scheduled' });
    const before = onInvalidate.mock.calls.length;
    runtime.stopObserving();
    expect(onInvalidate.mock.calls.length).toBe(before + 1);
    runtime.pause();
    expect(onInvalidate.mock.calls.length).toBe(before + 2);
    runtime.resume();
    runtime.clear();
    expect(onInvalidate.mock.calls.length).toBe(before + 3);
    runtime.configure({ ...ENABLED, enabled: false });
    expect(onInvalidate.mock.calls.length).toBe(before + 4);
  });

  it('单次入口（未武装但保留截图授权）：执行中 observing=true 可停止丢弃结果；完成后广播场景', async () => {
    const { runtime, timers, capture, analyze, onScene } = setup();
    runtime.configure({ enabled: false, petObservationIntervalSec: 300, petObservationScreenshot: true, petCloudVision: false, privacy: false });
    expect(timers.count()).toBe(0);
    let resolveFirst!: (frame: ObservationFramePayload) => void;
    capture.mockImplementationOnce(() => new Promise((resolve) => { resolveFirst = resolve; }));
    const pending = runtime.runOnce();
    await flush();
    expect(runtime.getStatus().observing).toBe(true);
    const stopped = runtime.stopObserving();
    expect(stopped.observing).toBe(false);
    resolveFirst(FRAME);
    expect(await pending).toBeNull();
    expect(analyze).not.toHaveBeenCalled();
    // 停止/清理会广播 null 场景事件让渲染层 store/提案失效，但不会广播任何摘要场景
    expect(onScene).toHaveBeenCalled();
    expect(onScene.mock.calls.every(([event]) => event.scene === null)).toBe(true);

    const scene = await runtime.runOnce();
    expect(scene).toEqual(makeScene());
    expect(analyze).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'user_once' }));
    expect(onScene).toHaveBeenLastCalledWith({ scene: makeScene(), trigger: 'user_once' });
    expect(runtime.getStatus().observing).toBe(false);
  });

  it('单飞互斥：定时轮次在途时 runOnce 直接跳过；单次请求不受定时开关与退避影响', async () => {
    const { runtime, timers, capture, analyze } = setup();
    let resolveCapture!: (frame: ObservationFramePayload) => void;
    capture.mockImplementationOnce(() => new Promise((resolve) => {
      resolveCapture = resolve;
    }));
    runtime.configure(ENABLED);
    timers.fire();
    await flush();
    expect(await runtime.runOnce()).toBeNull();
    expect(capture).toHaveBeenCalledTimes(1);
    resolveCapture(FRAME);
    await flush();
    expect(analyze).toHaveBeenCalledTimes(1);

    capture.mockImplementationOnce(async () => FRAME);
    const scene = await runtime.runOnce();
    expect(scene).toEqual(makeScene());
    expect(analyze).toHaveBeenLastCalledWith(expect.objectContaining({ mode: 'user_once' }));
    expect(capture).toHaveBeenCalledTimes(2);
  });
});
