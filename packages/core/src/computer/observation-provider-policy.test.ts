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

describe('WindowUiaObservationProvider area filter and candidate ordering', () => {
  const area = { x: 0, y: 100, width: 50, height: 50, space: 'dipGlobal' as const };

  it('窗口区域筛选：相交唯一、不相交 outside-area、非法区域/额外字段 invalid-query 且零调用', async () => {
    const near = win();
    const far = win({ handle: '5678', title: '计划 - 记事本', spatialRect: { ...spatialRect, x: 1000 } });
    const channel = makeChannel({ windowList: vi.fn(async () => ({ windows: [far, near] })) });
    const provider = makeProvider(channel);
    const result = unique(await provider.observe({ kind: 'window', titleQuery: '记事', area }));
    expect(result.target).toMatchObject({ targetId: 'window:1234', actionable: false });
    expect(await provider.observe({
      kind: 'window', titleQuery: '记事', area: { ...area, x: 900 },
    })).toMatchObject({
      status: 'unavailable', reason: 'outside-area', audit: { allowed: true, result: 'unavailable' },
    });

    const freshChannel = makeChannel();
    const fresh = makeProvider(freshChannel);
    const invalidQueries: unknown[] = [
      { kind: 'window', titleQuery: '记事', area: { ...area, width: 0 } },
      { kind: 'window', titleQuery: '记事', area: { ...area, space: 'image' } },
      { kind: 'window', titleQuery: '记事', area: { ...area, extra: 1 } },
      { kind: 'window', titleQuery: '记事', extra: 1 },
      { kind: 'uia-element', windowHandle: '1234', name: '保存', area: { ...area, height: -1 } },
    ];
    for (const query of invalidQueries) {
      expect(await fresh.observe(query as never)).toMatchObject({
        status: 'unavailable', reason: 'invalid-query',
        audit: { allowed: false, reason: 'invalid-query', result: 'invalid' },
      });
    }
    expect(freshChannel.windowList).not.toHaveBeenCalled();
    expect(freshChannel.uiaList).not.toHaveBeenCalled();
  });

  it('同名窗口候选截断前按前台优先排序，候选置信度低于 unverified 唯一目标', async () => {
    const back = win({ handle: '200', title: '计划 - 记事本', isForeground: false,
      rect: { x: 10, y: 10, width: 800, height: 600 } });
    const front = win({ handle: '100', title: '计划 - 记事本', isForeground: true,
      rect: { x: 50, y: 90, width: 800, height: 600 } });
    const provider = new WindowUiaObservationProvider({
      channel: makeChannel({ windowList: vi.fn(async () => ({ windows: [back, front] })) }),
      now: () => 1000, maxCandidates: 1,
    });
    const ambiguous = await provider.observe({ kind: 'window', titleQuery: '计划' });
    expect(ambiguous).toMatchObject({ status: 'needs_confirmation', reason: 'ambiguous-title' });
    if (ambiguous.status !== 'needs_confirmation') throw new Error('expected confirmation');
    expect(ambiguous.candidates).toEqual([{
      label: '计划 - 记事本', detail: 'notepad', handle: '100', foreground: true,
      confidence: 0.4, rect: { x: 50, y: 90, width: 800, height: 600 },
    }]);
  });

  it('UIA 区域+名称/类型组合筛选、同名候选排序、截断仍要求确认', async () => {
    const detailArea = { ...area, displayId: 'left', geometryVersion: 3 };
    const late = element({ runtimeId: '42.7.9', rect: { x: 30, y: 30, width: 20, height: 20 } });
    const early = element({ runtimeId: '42.7.8', rect: { x: 10, y: 10, width: 20, height: 20 } });
    const outside = element({ runtimeId: '42.7.7', spatialRect: { ...spatialRect, x: 5000 },
      rect: { x: 10, y: 10, width: 20, height: 20 } });
    const channel = makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', totalNodes: 3,
        elements: [late, outside, early],
      })),
    });
    const provider = makeProvider(channel);
    const ambiguous = await provider.observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存', controlType: 'button', area: detailArea,
    });
    expect(ambiguous).toMatchObject({ status: 'needs_confirmation', reason: 'ambiguous-name' });
    if (ambiguous.status !== 'needs_confirmation') throw new Error('expected confirmation');
    expect(ambiguous.candidates.map((item) => item.rect.y)).toEqual([10, 30]);
    expect(ambiguous.candidates.map((item) => item.confidence)).toEqual([0.4, 0.4]);

    expect(await provider.observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存', area: { ...detailArea, x: 900 },
    })).toMatchObject({ status: 'unavailable', reason: 'outside-area' });

    const truncated = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', totalNodes: 10, truncated: true,
        elements: [early],
      })),
    }));
    expect(await truncated.observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存', area: detailArea,
    })).toMatchObject({ status: 'needs_confirmation', reason: 'result-truncated' });

    const exact = await makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', totalNodes: 1, elements: [early],
      })),
    })).observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存', controlType: 'button', area: detailArea,
    });
    expect(exact.status).toBe('unique');
  });
});
