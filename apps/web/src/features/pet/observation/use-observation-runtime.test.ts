// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { renderHook } from '@testing-library/react';
import type { VoiceSettings } from '@wbfm/shared/schemas';
import type { WbfmObservationBridge } from '@wbfm/shared/observation';
import {
  buildObservationArmSettings,
  useObservationRuntime,
} from './use-observation-runtime';

function settings(overrides: Partial<VoiceSettings> = {}): VoiceSettings {
  return {
    petObservationEnabled: true,
    petObservationIntervalSec: 300,
    petObservationScreenshot: true,
    petCloudVision: false,
    petPrivacyMode: 'off',
    ...overrides,
  } as VoiceSettings;
}

function fakeBridge(): WbfmObservationBridge & { configure: ReturnType<typeof vi.fn> } {
  const status = { permission: 'unknown' as const, paused: false, active: false, audits: [] };
  return {
    configure: vi.fn(async () => status),
    pause: vi.fn(async () => status),
    resume: vi.fn(async () => status),
    clear: vi.fn(async () => status),
    getStatus: vi.fn(async () => status),
    onStatus: vi.fn(() => () => undefined),
  };
}

describe('useObservationRuntime（v7.67 M2 渲染层武装）', () => {
  afterEach(() => {
    if (window.wbfm) delete window.wbfm.observation;
  });

  it('按设置武装并在设置变更时重发；关闭/卸载拆除', () => {
    const bridge = fakeBridge();
    window.wbfm = { ...window.wbfm, observation: bridge };
    const { rerender, unmount } = renderHook(
      ({ value }: { value: VoiceSettings }) => useObservationRuntime(value),
      { initialProps: { value: settings() } },
    );
    expect(bridge.configure).toHaveBeenCalledTimes(1);
    expect(bridge.configure).toHaveBeenLastCalledWith({
      enabled: true,
      intervalSec: 300,
      screenshot: true,
      cloudVision: false,
      privacy: false,
    });

    rerender({ value: settings({ petObservationIntervalSec: 900, petCloudVision: true, petPrivacyMode: 'manual' }) });
    expect(bridge.configure).toHaveBeenLastCalledWith({
      enabled: true,
      intervalSec: 900,
      screenshot: true,
      cloudVision: true,
      privacy: true,
    });

    rerender({ value: settings({ petObservationEnabled: false }) });
    expect(bridge.configure).toHaveBeenLastCalledWith(expect.objectContaining({ enabled: false }));

    const callsBeforeUnmount = bridge.configure.mock.calls.length;
    unmount();
    expect(bridge.configure).toHaveBeenCalledTimes(callsBeforeUnmount + 1);
    expect(bridge.configure).toHaveBeenLastCalledWith({ enabled: false });
  });

  it('纯 Web 无桥 no-op；快照函数默认全关且隐私模式非 off 视为开启', () => {
    expect(() => {
      renderHook(() => useObservationRuntime(settings()));
    }).not.toThrow();
    expect(buildObservationArmSettings(null)).toEqual({
      enabled: false,
      screenshot: false,
      cloudVision: false,
      privacy: false,
    });
    expect(buildObservationArmSettings(settings({ petPrivacyMode: 'auto' })).privacy).toBe(true);
  });
});
