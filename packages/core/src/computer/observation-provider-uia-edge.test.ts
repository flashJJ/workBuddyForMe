import { describe, expect, it, vi } from 'vitest';
import type { UiaElement, WindowInfo } from '@wbfm/shared/schemas';
import {
  WindowUiaObservationProvider,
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

function makeProvider(channel: ObservationChannel = makeChannel()) {
  return new WindowUiaObservationProvider({ channel, now: () => 1000, ttlMs: 5000 });
}

function unique(result: DesktopObservationResult) {
  if (result.status !== 'unique') throw new Error(`expected unique, got ${result.status}:${result.reason}`);
  return result;
}

describe('WindowUiaObservationProvider custom-drawn / virtualized / permission / occlusion', () => {
  it('自绘 UI、无匹配虚拟化/离屏树、隐藏占位元素均 unavailable 且不生成目标', async () => {
    const cases: Array<{ payload: Record<string, unknown>; reason: string }> = [
      { payload: { customDrawn: true, elements: [element()], totalNodes: 1 }, reason: 'custom-drawn' },
      { payload: { virtualizedNodes: 2, elements: [], totalNodes: 2 }, reason: 'virtualized' },
      { payload: { offscreenNodes: 3, elements: [], totalNodes: 3 }, reason: 'offscreen' },
      { payload: { elements: [element({ virtualized: true })], totalNodes: 1 }, reason: 'virtualized' },
      { payload: { elements: [element({ isOffscreen: true })], totalNodes: 1 }, reason: 'offscreen' },
    ];
    for (const { payload, reason } of cases) {
      const provider = makeProvider(makeChannel({
        uiaList: vi.fn(async () => ({
          windowTitle: '记事本', windowHandle: '1234', elements: [], totalNodes: 0, ...payload,
        } as never)),
      }));
      const result = await provider.observe({
        kind: 'uia-element', targetId: 'guard', windowHandle: '1234', name: '保存',
      });
      expect(result).toMatchObject({ status: 'unavailable', reason });
      expect(provider.registry.size).toBe(0);
      expect(result.audit.result).toBe('unavailable');
    }
    const mixed = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', totalNodes: 2,
        elements: [element({ runtimeId: '42.7.9', isOffscreen: true }), element()],
      })),
    }));
    const ok = unique(await mixed.observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存',
    }));
    expect(ok.target).toMatchObject({ actionable: false, verificationState: 'verified' });
  });

  it('元素级遮挡：前台 visible/旧响应 verified；partial/occluded/unknown 降 unverified/0.5', async () => {
    const cases: Array<{ occlusion?: 'visible' | 'partial' | 'occluded' | 'unknown'; expected: string; confidence: number }> = [
      { occlusion: 'visible', expected: 'verified', confidence: 0.8 },
      { expected: 'verified', confidence: 0.8 },
      { occlusion: 'partial', expected: 'unverified', confidence: 0.5 },
      { occlusion: 'occluded', expected: 'unverified', confidence: 0.5 },
      { occlusion: 'unknown', expected: 'unverified', confidence: 0.5 },
    ];
    for (const { occlusion, expected, confidence } of cases) {
      const provider = makeProvider(makeChannel({
        uiaList: vi.fn(async () => ({
          windowTitle: '记事本', windowHandle: '1234', totalNodes: 1,
          elements: [element(occlusion ? { occlusion } : {})],
        })),
      }));
      const result = unique(await provider.observe({
        kind: 'uia-element', windowHandle: '1234', name: '保存',
      }));
      expect(result.target).toMatchObject({
        verificationState: expected, confidence, actionable: false, approachAnchor: null,
      });
      expect(result.target.targetRect).toMatchObject({ space: 'dipGlobal' });
    }
    const nonFg = makeProvider(makeChannel({
      windowList: vi.fn(async () => ({ windows: [win({ isForeground: false })] })),
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', totalNodes: 1,
        elements: [element({ occlusion: 'visible' })],
      })),
    }));
    expect(unique(await nonFg.observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存',
    })).target).toMatchObject({ verificationState: 'unverified', confidence: 0.5 });
  });

  it('权限不足/窗口不可用错误映射为脱敏原因，其余为 channel-unavailable', async () => {
    const cases: Array<{ error: unknown; reason: string }> = [
      { error: Object.assign(new Error('HTTP 403'), { code: 'uia_permission_denied', status: 403 }), reason: 'permission-denied' },
      { error: new Error('控制通道返回 HTTP 403：{"error":"uia_permission_denied"}'), reason: 'permission-denied' },
      { error: Object.assign(new Error('HTTP 404'), { code: 'uia_window_not_available' }), reason: 'window-not-available' },
      { error: new Error('boom'), reason: 'channel-unavailable' },
    ];
    for (const { error, reason } of cases) {
      const provider = makeProvider(makeChannel({
        uiaList: vi.fn(async () => { throw error; }),
      }));
      const result = await provider.observe({
        kind: 'uia-element', targetId: 'deny', windowHandle: '1234', name: '保存',
      });
      expect(result).toMatchObject({ status: 'unavailable', reason, audit: { result: 'unavailable' } });
      expect(provider.registry.size).toBe(0);
    }
  });

  it('畸形新字段（非布尔自绘、负计数、非法遮挡值）整包拒绝为 invalid-response', async () => {
    const badPayloads: Array<Record<string, unknown>> = [
      { customDrawn: 'yes' }, { offscreenNodes: -1 }, { virtualizedNodes: 1.5 },
      { elements: [element({ occlusion: 'hidden' as never })] },
      { elements: [element({ virtualized: 'yes' as never })] },
    ];
    for (const payload of badPayloads) {
      const provider = makeProvider(makeChannel({
        uiaList: vi.fn(async () => ({
          windowTitle: '记事本', windowHandle: '1234', totalNodes: 1, ...payload,
        } as never)),
      }));
      expect(await provider.observe({
        kind: 'uia-element', windowHandle: '1234', name: '保存',
      })).toMatchObject({ status: 'unavailable', reason: 'invalid-response' });
    }
  });

  it('TR-7.3 边界：通道超时/断开/畸形响应即使带敏感正文也只返回脱敏原因，且后续内置观察可恢复', async () => {
    const canary = 'token=sk-canary-tr73; C:\\Users\\private\\note.txt; body=机密正文';
    let attempt = 0;
    const provider = makeProvider(makeChannel({
      uiaList: vi.fn(async () => {
        attempt += 1;
        if (attempt === 1) {
          throw Object.assign(new Error(`connect timeout: ${canary}`), { name: 'TimeoutError' });
        }
        if (attempt === 2) return { windowTitle: '记事本', error: canary } as never;
        return { windowTitle: '记事本', windowHandle: '1234', totalNodes: 1, elements: [element()] };
      }),
    }));
    const timedOut = await provider.observe({
      kind: 'uia-element', targetId: 'tr73', windowHandle: '1234', name: '保存',
    });
    expect(timedOut).toMatchObject({ status: 'unavailable', reason: 'channel-unavailable' });
    const malformed = await provider.observe({
      kind: 'uia-element', targetId: 'tr73', windowHandle: '1234', name: '保存',
    });
    expect(malformed).toMatchObject({ status: 'unavailable', reason: 'invalid-response' });
    expect(provider.registry.size).toBe(0);
    const serialized = JSON.stringify({ timedOut, malformed, audits: provider.recentAudit() });
    expect(serialized).not.toContain('sk-canary-tr73');
    expect(serialized).not.toContain('private');
    expect(serialized).not.toContain('机密正文');
    const recovered = unique(await provider.observe({
      kind: 'uia-element', targetId: 'tr73', windowHandle: '1234', name: '保存',
    }));
    expect(recovered.target).toMatchObject({ actionable: false, verificationState: 'verified' });
  });
});
