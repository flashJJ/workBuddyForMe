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

describe('WindowUiaObservationProvider UIA observation', () => {
  it('先用 window_list 消歧并以精确 HWND 查 UIA；前台窗口内元素生成只读目标', async () => {
    const channel = makeChannel();
    const provider = makeProvider(channel);
    const result = unique(await provider.observe({
      kind: 'uia-element', targetId: 'save', windowTitleQuery: '记事', name: '保存', controlType: 'button',
    }));
    expect(channel.windowList).toHaveBeenCalledTimes(1);
    expect(channel.uiaList).toHaveBeenCalledWith({ windowHandle: '1234', maxNodes: 200 }, undefined);
    expect(result.target).toMatchObject({
      targetId: 'save', observationGeneration: 1, kind: 'button',
      providerIdentity: { provider: 'uia', windowHandle: '1234', processId: 42, uiaPath: '42.7.8' },
      verificationState: 'verified', actionable: false, confidence: 0.8,
    });
    expect(result.audit).toMatchObject({ kind: 'uia_tree', result: 'success' });
  });

  it('非前台窗口元素为 unverified；未知句柄/多义窗口不调用 UIA 路由', async () => {
    const channel = makeChannel({
      windowList: vi.fn(async () => ({
        windows: [
          win({ isForeground: false }),
          win({ handle: '5678', title: '计划 - 记事本', isForeground: true }),
        ],
      })),
    });
    const provider = makeProvider(channel);
    const unfocused = unique(await provider.observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存',
    }));
    expect(unfocused.target).toMatchObject({
      verificationState: 'unverified', actionable: false, confidence: 0.5,
      targetRect: { displayId: 'left' },
    });
    const ambiguous = await provider.observe({
      kind: 'uia-element', windowTitleQuery: '记事', name: '保存',
    });
    expect(ambiguous).toMatchObject({ status: 'needs_confirmation', reason: 'ambiguous-title' });
    const missing = await provider.observe({
      kind: 'uia-element', windowHandle: '9999', name: '保存',
    });
    expect(missing).toMatchObject({ status: 'unavailable', reason: 'window-not-available' });
    expect(channel.uiaList).toHaveBeenCalledTimes(1);
  });

  it('进程/根句柄不匹配、空树、截断/同名、畸形响应均拒绝生成可信目标', async () => {
    const mismatch = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', elements: [element({ processId: 99 })], totalNodes: 1,
      })),
    }));
    expect(await mismatch.observe({ kind: 'uia-element', windowHandle: '1234', name: '保存' }))
      .toMatchObject({ status: 'unavailable', reason: 'identity-mismatch' });
    const wrongRoot = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '9999', elements: [element()], totalNodes: 1,
      })),
    }));
    expect(await wrongRoot.observe({ kind: 'uia-element', windowHandle: '1234', name: '保存' }))
      .toMatchObject({ status: 'unavailable', reason: 'identity-mismatch' });
    const missingRootHandle = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', elements: [element()], totalNodes: 1,
      })),
    }));
    expect(await missingRootHandle.observe({ kind: 'uia-element', windowHandle: '1234', name: '保存' }))
      .toMatchObject({ status: 'unavailable', reason: 'identity-mismatch' });
    const childWindow = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', totalNodes: 1,
        elements: [element({ windowHandle: '9999' })],
      })),
    }));
    const childTarget = unique(await childWindow.observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存',
    }));
    expect(childTarget.target.providerIdentity).toMatchObject({
      provider: 'uia', windowHandle: '1234', processId: 42, uiaPath: '42.7.8',
    });

    const empty = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', elements: [], totalNodes: 1,
      })),
    }));
    const emptyResult = await empty.observe({ kind: 'uia-element', windowHandle: '1234', name: '保存' });
    expect(emptyResult).toMatchObject({ status: 'unavailable', reason: 'empty' });
    expect(emptyResult.audit.result).toBe('empty');

    const truncated = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', elements: [element()], totalNodes: 50,
      })),
    }));
    expect(await truncated.observe({ kind: 'uia-element', windowHandle: '1234', name: '保存' }))
      .toMatchObject({ status: 'needs_confirmation', reason: 'result-truncated' });

    const ambiguous = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', totalNodes: 2,
        elements: [element(), element({ runtimeId: '42.7.9' })],
      })),
    }));
    expect(await ambiguous.observe({ kind: 'uia-element', windowHandle: '1234', name: '保存' }))
      .toMatchObject({ status: 'needs_confirmation', reason: 'ambiguous-name' });

    const malformed = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', elements: 'oops', totalNodes: 3,
      } as never)),
    }));
    expect(await malformed.observe({ kind: 'uia-element', windowHandle: '1234', name: '保存' }))
      .toMatchObject({ status: 'unavailable', reason: 'invalid-response' });
  });

  it('缺省 targetId 稳定派生并递增代际；超长 identity 不越界；身份变化拒绝旧 ID', async () => {
    const provider = makeProvider();
    const first = unique(await provider.observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存',
    }));
    const second = unique(await provider.observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存',
    }));
    expect(first.target.targetId).toBe('uia:1234:42.7.8');
    expect(second.target.observationGeneration).toBe(2);
    expect(provider.registry.size).toBe(1);

    const longChannel = makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', totalNodes: 1,
        elements: [element({ runtimeId: `42.${'7'.repeat(300)}` })],
      })),
    });
    const longProvider = makeProvider(longChannel);
    const longFirst = unique(await longProvider.observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存',
    }));
    const longSecond = unique(await longProvider.observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存',
    }));
    expect(longFirst.target.targetId.length).toBeLessThanOrEqual(160);
    expect(longSecond.target.targetId).toBe(longFirst.target.targetId);
    expect(longSecond.target.observationGeneration).toBe(2);

    let runtimeId = '42.7.8';
    const conflictProvider = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', totalNodes: 1,
        elements: [element({ runtimeId })],
      })),
    }));
    unique(await conflictProvider.observe({
      kind: 'uia-element', targetId: 'fixed', windowHandle: '1234', name: '保存',
    }));
    runtimeId = '42.7.9';
    expect(await conflictProvider.observe({
      kind: 'uia-element', targetId: 'fixed', windowHandle: '1234', name: '保存',
    })).toMatchObject({ status: 'unavailable', reason: 'identity-conflict' });
    expect(conflictProvider.registry.size).toBe(0);
  });

  it('显式 truncated 标志优先：过滤离屏节点不误判截断，真截断仍要求确认，畸形类型拒绝', async () => {
    const untruncated = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', totalNodes: 10, truncated: false,
        elements: [element()],
      })),
    }));
    const observed = unique(await untruncated.observe({
      kind: 'uia-element', windowHandle: '1234', name: '保存',
    }));
    expect(observed.target.observationGeneration).toBe(1);

    const explicitTruncated = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', totalNodes: 1, truncated: true,
        elements: [element()],
      })),
    }));
    expect(await explicitTruncated.observe({ kind: 'uia-element', windowHandle: '1234', name: '保存' }))
      .toMatchObject({ status: 'needs_confirmation', reason: 'result-truncated' });

    const malformedFlag = makeProvider(makeChannel({
      uiaList: vi.fn(async () => ({
        windowTitle: '记事本', windowHandle: '1234', totalNodes: 1, truncated: 'yes',
        elements: [element()],
      } as never)),
    }));
    expect(await malformedFlag.observe({ kind: 'uia-element', windowHandle: '1234', name: '保存' }))
      .toMatchObject({ status: 'unavailable', reason: 'invalid-response' });
  });

  it('非法查询直接拒绝且不访问控制通道', async () => {
    const channel = makeChannel();
    const provider = makeProvider(channel);
    for (const query of [
      { kind: 'uia-element' as const, name: '保存' },
      { kind: 'uia-element' as const, windowHandle: '1234', name: ' ' },
      { kind: 'uia-element' as const, windowHandle: 'abc', name: '保存' },
      { kind: 'uia-element' as const, windowHandle: '1234', name: '保存', maxNodes: 501 },
      { kind: 'window' as const, titleQuery: ' ' },
      { kind: 'window' as const, targetId: ' ', titleQuery: '记事' },
      { kind: 'window' as const, targetId: 'x'.repeat(161), titleQuery: '记事' },
    ]) {
      expect(await provider.observe(query)).toMatchObject({ status: 'unavailable', reason: 'invalid-query' });
    }
    expect(channel.windowList).not.toHaveBeenCalled();
    expect(channel.uiaList).not.toHaveBeenCalled();
  });
});
