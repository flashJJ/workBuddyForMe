// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ObservationSceneEvent } from '@wbfm/shared/observation';
import type { ObservationSceneSummary } from '@wbfm/shared/schemas';
import type { WbfmObservationBridge } from '@wbfm/shared/observation';
import { useObservationBridgeStatus, useObservationSceneResponder } from './use-pet-observation';
import { observationSceneStore } from './observation-scene-store';
import type { ObservationResponderGates } from './observation-responder';

function scene(overrides: Partial<ObservationSceneSummary> = {}): ObservationSceneSummary {
  return {
    at: Date.now(),
    source: 'screenshot',
    provider: 'local',
    fingerprint: 'obs:hook111',
    summary: '用户在表格里维护数据',
    salience: 'normal',
    sensitive: false,
    targets: [],
    ...overrides,
  };
}

function setupBridge() {
  let sceneListener: ((event: ObservationSceneEvent) => void) | null = null;
  const bridge: Partial<WbfmObservationBridge> = {
    onScene: (cb) => { sceneListener = cb; return () => { sceneListener = null; }; },
  };
  window.wbfm = { ...window.wbfm, observation: bridge as WbfmObservationBridge };
  return {
    emit: (event: ObservationSceneEvent) => { sceneListener?.(event); },
    isSubscribed: () => sceneListener !== null,
  };
}

describe('usePetObservation（v7.68 M1 场景事件→队列→展示）', () => {
  afterEach(() => {
    if (window.wbfm) delete window.wbfm.observation;
    observationSceneStore.clear();
    vi.useRealTimers();
  });

  it('单次→摘要→展示一次；同指纹重复被冷却跳过；low 只写 store 不入队', () => {
    const { emit, isSubscribed } = setupBridge();
    const onSurfaced = vi.fn();
    const { unmount } = renderHook(() => useObservationSceneResponder({
      onSurfaced,
      gates: {},
      paused: false,
    }));
    act(() => { emit({ scene: scene(), trigger: 'user_once' }); });
    expect(onSurfaced).toHaveBeenCalledTimes(1);
    expect(onSurfaced.mock.calls[0]![0].summary).toBe('用户在表格里维护数据');
    expect(onSurfaced.mock.calls[0]![1]).toBe('user_once');
    act(() => { emit({ scene: scene({ at: Date.now() }), trigger: 'scheduled' }); });
    expect(onSurfaced).toHaveBeenCalledTimes(1);
    act(() => {
      emit({
        scene: scene({ at: Date.now(), salience: 'low', fingerprint: 'obs:low', summary: '低重要度摘要' }),
        trigger: 'scheduled',
      });
    });
    expect(onSurfaced).toHaveBeenCalledTimes(1);
    expect(observationSceneStore.get()?.summary).toBe('低重要度摘要');
    unmount();
    expect(isSubscribed()).toBe(false);
  });

  it('软门禁排队、解除后 drain；槽忙不覆盖当前展示，释放后高优先级继续出队', () => {
    const { emit } = setupBridge();
    const onSurfaced = vi.fn();
    let gates: ObservationResponderGates = { typing: true };
    const { rerender } = renderHook(({ current }) => useObservationSceneResponder({
      onSurfaced,
      gates: current,
      paused: false,
    }), { initialProps: { current: gates } });
    act(() => { emit({ scene: scene({ at: Date.now(), fingerprint: 'obs:first' }), trigger: 'scheduled' }); });
    expect(onSurfaced).not.toHaveBeenCalled();

    gates = { typing: false };
    rerender({ current: gates });
    expect(onSurfaced).toHaveBeenCalledTimes(1);
    expect(onSurfaced.mock.calls[0]![0].fingerprint).toBe('obs:first');

    // 当前观察展示占用槽位：后续 high 事件排队不覆盖，也不受 normal 全局冷却限制
    gates = { slotBusy: true };
    rerender({ current: gates });
    act(() => {
      emit({
        scene: scene({ at: Date.now(), fingerprint: 'obs:second', salience: 'high', summary: '高价值场景' }),
        trigger: 'scheduled',
      });
    });
    expect(onSurfaced).toHaveBeenCalledTimes(1);

    gates = { slotBusy: false };
    rerender({ current: gates });
    expect(onSurfaced).toHaveBeenCalledTimes(2);
    expect(onSurfaced.mock.calls[1]![0].fingerprint).toBe('obs:second');
  });

  it('硬门禁清空队列并通知清理；恢复后不补播；cleared/敏感事件清空 store', () => {
    const { emit } = setupBridge();
    const onSurfaced = vi.fn();
    const onCleared = vi.fn();
    let gates: ObservationResponderGates = { typing: true };
    const { rerender } = renderHook(({ current }) => useObservationSceneResponder({
      onSurfaced,
      onCleared,
      gates: current,
      paused: false,
    }), { initialProps: { current: gates } });
    act(() => {
      emit({ scene: scene({ at: Date.now(), fingerprint: 'obs:queued', salience: 'high' }), trigger: 'scheduled' });
    });
    expect(onSurfaced).not.toHaveBeenCalled();

    gates = { quiet: true };
    rerender({ current: gates });
    expect(onCleared).toHaveBeenCalledTimes(1);
    expect(observationSceneStore.get()).toBeNull();

    gates = {};
    rerender({ current: gates });
    expect(onSurfaced).not.toHaveBeenCalled();

    // 入队后再收到 cleared/敏感事件：队列清空并清理 store
    gates = { typing: true };
    rerender({ current: gates });
    act(() => {
      emit({ scene: scene({ at: Date.now(), fingerprint: 'obs:clear1', salience: 'high' }), trigger: 'scheduled' });
    });
    act(() => { emit({ scene: null, trigger: 'cleared' }); });
    expect(observationSceneStore.get()).toBeNull();
    gates = {};
    rerender({ current: gates });
    expect(onSurfaced).not.toHaveBeenCalled();

    act(() => {
      emit({ scene: scene({ at: Date.now(), sensitive: true }), trigger: 'scheduled' });
    });
    expect(observationSceneStore.get()).toBeNull();
    expect(onCleared).toHaveBeenCalledTimes(3);
  });

  it('硬门禁期间迟到 scene 事件不写入短 TTL store', () => {
    const { emit } = setupBridge();
    const onSurfaced = vi.fn();
    renderHook(() => useObservationSceneResponder({
      onSurfaced,
      gates: { privacy: true },
      paused: false,
    }));
    act(() => {
      emit({ scene: scene({ at: Date.now(), fingerprint: 'obs:gate', summary: '隐私门禁场景' }), trigger: 'scheduled' });
    });
    expect(observationSceneStore.get()).toBeNull();
    expect(onSurfaced).not.toHaveBeenCalled();
  });

  it('暂停清空队列与冷却账本；卸载清理定时器与订阅', () => {
    const { emit, isSubscribed } = setupBridge();
    const onSurfaced = vi.fn();
    const onCleared = vi.fn();
    let gates: ObservationResponderGates = { typing: true };
    let paused = false;
    const { rerender, unmount } = renderHook(({ current, isPaused }) => useObservationSceneResponder({
      onSurfaced,
      onCleared,
      gates: current,
      paused: isPaused,
    }), { initialProps: { current: gates, isPaused: paused } });
    act(() => {
      emit({ scene: scene({ at: Date.now(), fingerprint: 'obs:pause1', salience: 'high' }), trigger: 'scheduled' });
    });
    paused = true;
    rerender({ current: gates, isPaused: paused });
    expect(onCleared).toHaveBeenCalledTimes(1);

    // 恢复且软门禁解除：队列已在暂停时清空，不补播
    gates = {};
    paused = false;
    rerender({ current: gates, isPaused: paused });
    expect(onSurfaced).not.toHaveBeenCalled();

    // 暂停期间迟到的场景事件不得写入短 TTL store
    paused = true;
    rerender({ current: gates, isPaused: paused });
    act(() => {
      emit({ scene: scene({ at: Date.now(), fingerprint: 'obs:late', summary: '暂停期间迟到场景' }), trigger: 'scheduled' });
    });
    expect(observationSceneStore.get()).toBeNull();
    expect(onSurfaced).not.toHaveBeenCalled();

    unmount();
    expect(isSubscribed()).toBe(false);
  });

  it('定时器在队列事件 TTL 到期后清理，不补播过期场景', () => {
    vi.useFakeTimers();
    vi.setSystemTime(1_000_000);
    const { emit } = setupBridge();
    const onSurfaced = vi.fn();
    const gates: ObservationResponderGates = { typing: true };
    renderHook(() => useObservationSceneResponder({ onSurfaced, gates, paused: false }));
    act(() => {
      emit({ scene: scene({ at: Date.now(), fingerprint: 'obs:expire1', salience: 'high' }), trigger: 'scheduled' });
    });
    expect(onSurfaced).not.toHaveBeenCalled();
    act(() => { vi.advanceTimersByTime(120_001); });
    expect(onSurfaced).not.toHaveBeenCalled();
  });

  it('运行态桥：读取 observing 状态并支持停止在途观察', async () => {
    const stop = vi.fn(async () => ({
      permission: 'unknown' as const, paused: false, active: true, observing: false, audits: [],
    }));
    const status = {
      permission: 'unknown' as const, paused: false, active: true, observing: true, audits: [],
    };
    const bridge: Partial<WbfmObservationBridge> = {
      getStatus: vi.fn(async () => status),
      onStatus: () => () => undefined,
      stop,
    };
    window.wbfm = { ...window.wbfm, observation: bridge as WbfmObservationBridge };
    const { result, unmount } = renderHook(() => useObservationBridgeStatus());
    await act(async () => { await Promise.resolve(); });
    expect(result.current.status?.observing).toBe(true);
    act(() => { result.current.stop(); });
    expect(stop).toHaveBeenCalledTimes(1);
    unmount();
  });
});
