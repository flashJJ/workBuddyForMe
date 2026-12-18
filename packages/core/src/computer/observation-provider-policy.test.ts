import { describe, expect, it, vi } from 'vitest';
import type { UiaElement, WindowInfo } from '@wbfm/shared/schemas';
import {
  WindowUiaObservationProvider,
  type DesktopObservationOptions,
  type DesktopObservationResult,
  type ObservationChannel,
} from './observation-provider';

const spatialRect = {
  space: 'dipGlobal' as const, x: -400, y: 20, width: 800, height: 600,
  displayId: 'left', scaleFactor: 1.5, geometryVersion: 3, observedAt: 1000,
};

function win(overrides: Partial<WindowInfo> = {}): WindowInfo {
  return {
    handle: '1234', title: '无标题 - 记事本', processName: 'notepad', processId: 42,
    rect: { x: 0, y: 0, width: 800, height: 600 }, spatialRect, isForeground: true, ...overrides,
  };
}

function element(overrides: Partial<UiaElement> = {}): UiaElement {
  return {
    name: '保存', controlType: 'Button', automationId: 'save', runtimeId: '42.7.8',
    windowHandle: '1234', processId: 42, rect: { x: 10, y: 10, width: 60, height: 30 },
    spatialRect, interactable: true, ...overrides,
  };
}

function makeChannel(overrides: Partial<ObservationChannel> = {}): ObservationChannel {
  return {
    windowList: vi.fn(async () => ({ windows: [win()] })),
    uiaList: vi.fn(async () => ({
      windowTitle: '无标题 - 记事本', windowHandle: '1234', elements: [element()], totalNodes: 1,
    })),
    ...overrides,
  };
}

function makeProvider(channel: ObservationChannel = makeChannel(), now = 1000) {
  return new WindowUiaObservationProvider({ channel, now: () => now, ttlMs: 5000 });
}

function unique(result: DesktopObservationResult) {
  if (result.status !== 'unique') throw new Error(`expected unique, got ${result.status}:${result.reason}`);
  return result;
}

describe('WindowUiaObservationProvider policy gate and clear', () => {
  it('默认设置与非法定时设置下 UIA 零调用；显式合法设置才放行；全部暂停原因清目标且不访问通道', async () => {
    const channel = makeChannel();
    const provider = makeProvider(channel);
    const denied: Array<{ options: DesktopObservationOptions; reason: string }> = [
      { options: { mode: 'scheduled' }, reason: 'scheduled-disabled' },
      { options: { mode: 'scheduled', settings: { petObservationEnabled: true, petObservationIntervalSec: 30 } }, reason: 'interval-invalid' },
      { options: { mode: 'scheduled', settings: { petObservationEnabled: true, petObservationIntervalSec: 59.5 } }, reason: 'interval-invalid' },
      { options: { mode: 'scheduled', settings: { petObservationEnabled: true, petObservationIntervalSec: 86_401 } }, reason: 'interval-invalid' },
      { options: { mode: 'scheduled', settings: { petObservationEnabled: true, petObservationIntervalSec: Number.NaN } }, reason: 'interval-invalid' },
      { options: { settings: { petObservationScreenshot: true, petCloudVision: true }, context: { locked: true } }, reason: 'locked' },
    ];
    for (const { options, reason } of denied) {
      const result = await provider.observe({ kind: 'uia-element', windowHandle: '1234', name: '保存' }, options);
      expect(result).toMatchObject({
        status: 'unavailable', reason, audit: { allowed: false, reason, result: 'unavailable' },
      });
    }
    expect(channel.windowList).not.toHaveBeenCalled();
    expect(channel.uiaList).not.toHaveBeenCalled();

    const allowed = unique(await provider.observe(
      { kind: 'uia-element', windowHandle: '1234', name: '保存' },
      { mode: 'scheduled', settings: { petObservationEnabled: true, petObservationIntervalSec: 60 } },
    ));
    expect(allowed.audit).toMatchObject({ allowed: true, reason: 'scheduled' });
    expect(channel.uiaList).toHaveBeenCalledTimes(1);

    const pauseCases = [
      [{ locked: true }, 'locked'], [{ sleeping: true }, 'sleeping'], [{ meeting: true }, 'meeting'],
      [{ fullscreen: true }, 'fullscreen'], [{ privacy: true }, 'privacy'],
      [{ userPaused: true }, 'user-paused'], [{ lowBattery: true }, 'low-battery'],
      [{ sensitiveApp: true }, 'sensitive-app'],
    ] as const;
    for (const [context, reason] of pauseCases) {
      const pauseChannel = makeChannel();
      const pauseProvider = makeProvider(pauseChannel);
      unique(await pauseProvider.observe({ kind: 'window', targetId: 'w1', titleQuery: '记事' }));
      const callsBefore = (pauseChannel.windowList as ReturnType<typeof vi.fn>).mock.calls.length;
      const paused = await pauseProvider.observe(
        { kind: 'window', targetId: 'w1', titleQuery: '记事' }, { context },
      );
      expect(paused).toMatchObject({ status: 'unavailable', reason });
      expect((pauseChannel.windowList as ReturnType<typeof vi.fn>).mock.calls.length).toBe(callsBefore);
      expect(pauseProvider.registry.size).toBe(0);
      expect(pauseProvider.recentAudit()).toHaveLength(1);
      expect(pauseProvider.recentAudit()[0]).toMatchObject({ allowed: false, reason });
    }
  });

  it('清除后目标与审计摘要不可再读取；查询/标题中的路径、URL、token 与正文不进入审计或目标', async () => {
    const secretTitle = 'C:\\Users\\secret\\合同.docx https://internal.test/path?token=tok-123 正文保密';
    const secretName = '保存 token=tok-123 C:\\secret\\正文';
    const channel = makeChannel({
      windowList: vi.fn(async () => ({ windows: [win({ title: secretTitle })] })),
      uiaList: vi.fn(async () => ({
        windowTitle: secretTitle, windowHandle: '1234', totalNodes: 1,
        elements: [element({ name: secretName })],
      })),
    });
    const provider = makeProvider(channel);
    const observed = unique(await provider.observe({
      kind: 'uia-element', targetId: 't1', windowHandle: '1234', name: secretName,
    }));
    const serialized = JSON.stringify({
      audit: observed.audit, audits: provider.recentAudit(), target: observed.target,
    });
    for (const secret of ['C:\\Users', 'https://', 'tok-123', '正文保密', 'secret', '合同']) {
      expect(serialized).not.toContain(secret);
    }
    expect(Object.keys(observed.audit).sort()).toEqual(['allowed', 'at', 'kind', 'provider', 'reason', 'result']);
    expect(provider.registry.get('t1', 1, 1000)).not.toBeNull();
    provider.clearTargets();
    expect(provider.registry.size).toBe(0);
    expect(provider.registry.get('t1', 1, 1000)).toBeNull();
    expect(provider.registry.list(1000)).toEqual([]);
    expect(provider.recentAudit()).toEqual([]);
  });
});
