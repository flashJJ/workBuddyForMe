// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { act, renderHook } from '@testing-library/react';
import type { ObservationSceneEvent } from '@wbfm/shared/observation';
import type { ObservationSceneSummary } from '@wbfm/shared/schemas';
import type { WbfmObservationBridge } from '@wbfm/shared/observation';
import { useObservationBridgeStatus, useObservationSceneResponder } from './use-pet-observation';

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

describe('usePetObservation（v7.67 M3 场景事件→气泡）', () => {
  afterEach(() => {
    if (window.wbfm) delete window.wbfm.observation;
  });

  it('单次→摘要→气泡：事件到达触发一次表现，同指纹重复不刷屏；低重要度静默', () => {
    let sceneListener: ((event: ObservationSceneEvent) => void) | null = null;
    const bridge: Partial<WbfmObservationBridge> = {
      onScene: (cb) => { sceneListener = cb; return () => { sceneListener = null; }; },
    };
    window.wbfm = { ...window.wbfm, observation: bridge as WbfmObservationBridge };
    const onSurfaced = vi.fn();
    const { unmount } = renderHook(() => useObservationSceneResponder({
      onSurfaced,
      gates: {},
      paused: false,
    }));
    act(() => { sceneListener?.({ scene: scene(), trigger: 'user_once' }); });
    expect(onSurfaced).toHaveBeenCalledTimes(1);
    expect(onSurfaced.mock.calls[0]![0].summary).toBe('用户在表格里维护数据');
    expect(onSurfaced.mock.calls[0]![1]).toBe('user_once');
    act(() => { sceneListener?.({ scene: scene({ at: Date.now() }), trigger: 'scheduled' }); });
    expect(onSurfaced).toHaveBeenCalledTimes(1);
    act(() => { sceneListener?.({ scene: scene({ at: Date.now(), salience: 'low', fingerprint: 'obs:low' }), trigger: 'scheduled' }); });
    expect(onSurfaced).toHaveBeenCalledTimes(1);
    unmount();
    expect(sceneListener).toBeNull();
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
