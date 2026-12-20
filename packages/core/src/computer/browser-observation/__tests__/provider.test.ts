import { describe, expect, it } from 'vitest';
import type { BrowserObserveResponse, SpatialRect } from '@wbfm/shared/schemas';
import { createBrowserTargetReobservePort } from '../../../tools/computer/target-guard/target-reobserve';
import { BrowserDomObservationProvider, browserElementKind } from '../provider';

const spatialRect: SpatialRect = {
  space: 'dipGlobal', x: 100, y: 200, width: 120, height: 32,
  displayId: 'main', scaleFactor: 1.25, geometryVersion: 4, observedAt: 1000,
};

function response(overrides: Partial<BrowserObserveResponse> = {}): BrowserObserveResponse {
  return {
    ok: true,
    frameId: 'main',
    pageGeneration: 3,
    coordinateMapping: 'screen',
    elements: [
      {
        elementRef: 'g3:aaaaaaaaaaaaaaaa',
        role: 'button',
        name: '提交',
        textSummary: '提交表单',
        rect: { x: 10, y: 20, width: 80, height: 24 },
        visible: true,
        spatialRect,
      },
      {
        elementRef: 'g3:bbbbbbbbbbbbbbbb',
        role: 'textbox',
        name: '姓名',
        rect: { x: 10, y: 60, width: 80, height: 24 },
        visible: true,
        disabled: true,
        spatialRect,
      },
    ],
    ...overrides,
  };
}

describe('v7.10 Task 4：BrowserDomObservationProvider 目标登记', () => {
  it('按真实 browser_observe 响应登记 browser-dom 目标并递增代际（共用 registry）', () => {
    let now = 1000;
    const provider = new BrowserDomObservationProvider({ now: () => now, ttlMs: 5000 });
    const first = provider.register('run-1', response());
    expect(first).toHaveLength(2);
    expect(first[0]).toMatchObject({
      label: '提交',
      role: 'button',
      elementRef: 'g3:aaaaaaaaaaaaaaaa',
      target: {
        kind: 'button',
        verificationState: 'verified',
        actionable: false,
        observationGeneration: 1,
        providerIdentity: {
          provider: 'browser-dom', runId: 'run-1', frameId: 'main',
          elementRef: 'g3:aaaaaaaaaaaaaaaa', pageGeneration: 3,
        },
        targetRect: spatialRect,
      },
    });
    expect(first[1]!.target).toMatchObject({
      kind: 'text',
      verificationState: 'unverified',
      actionable: false,
      observationGeneration: 1,
    });
    expect(first[0]!.target.targetId).not.toBe(first[1]!.target.targetId);

    now = 2000;
    const second = provider.register('run-1', response());
    expect(second[0]!.target.observationGeneration).toBe(2);
    const stored = provider.registry.get(first[0]!.target.targetId, 2, 2000);
    expect(stored?.observationGeneration).toBe(2);
  });

  it('coordinateMapping=dom-only / 缺 spatialRect / 失败响应不冒充 verified', () => {
    const provider = new BrowserDomObservationProvider({ now: () => 1000, ttlMs: 5000 });
    const domOnly = provider.register('run-1', response({ coordinateMapping: 'dom-only' }));
    expect(domOnly[0]!.target.verificationState).toBe('unverified');
    const noRect = provider.register('run-1', {
      ok: true, frameId: 'main', pageGeneration: 4, coordinateMapping: 'screen',
      elements: [{
        elementRef: 'g4:cccccccccccccccc', role: 'link', name: '详情',
        rect: { x: 0, y: 0, width: 10, height: 10 }, visible: true, spatialRect: null,
      }],
    });
    expect(noRect[0]!.target.verificationState).toBe('unverified');
    expect(noRect[0]!.target.kind).toBe('link');

    expect(provider.register('run-1', { ok: false, error: 'NO_SESSION' })).toEqual([]);
    // TR-7.3 边界：失败响应即使带敏感文本也不登记目标、不回显错误正文
    expect(provider.register('run-1', {
      ok: false,
      error: 'timeout token=sk-canary path=C:\\Users\\private\\note.txt body=机密正文' as never,
    })).toEqual([]);
    expect(provider.register('run-1', { ok: true, elements: [] })).toEqual([]);
    expect(browserElementKind('textbox')).toBe('text');
    expect(browserElementKind('button')).toBe('button');
    expect(browserElementKind('unknown-role')).toBe('point');
  });

  it('登记结果与 Task 3 browser-dom 复核端口契约一致（elementRef/frame/pageGeneration/rect）', async () => {
    const provider = new BrowserDomObservationProvider({ now: () => 1000, ttlMs: 5000 });
    const [button] = provider.register('run-1', response());
    const port = createBrowserTargetReobservePort({
      browserObserve: async () => response(),
    });
    const reobserved = await port({
      providerIdentity: button!.target.providerIdentity,
      targetId: button!.target.targetId,
      targetKind: button!.target.kind,
      expectedGeneration: button!.target.observationGeneration,
      toolName: 'browser_click',
      now: 1000,
      ttlMs: 5000,
    });
    expect(reobserved.ok).toBe(true);
    if (reobserved.ok) {
      expect(reobserved.snapshot).toMatchObject({
        kind: 'button',
        verificationState: 'verified',
        rect: spatialRect,
        visible: true,
        browser: {
          runId: 'run-1', frameId: 'main', pageGeneration: 3,
          elementRef: 'g3:aaaaaaaaaaaaaaaa', coordinateMapping: 'screen',
        },
      });
    }

    // 页面代际变化后旧目标复核失败（DOM_NAVIGATED）
    const navigatedPort = createBrowserTargetReobservePort({
      browserObserve: async () => response({ pageGeneration: 4 }),
    });
    const navigated = await navigatedPort({
      providerIdentity: button!.target.providerIdentity,
      targetId: button!.target.targetId,
      targetKind: button!.target.kind,
      expectedGeneration: button!.target.observationGeneration,
      toolName: 'browser_click',
      now: 1000,
    });
    expect(navigated).toMatchObject({ ok: false, reasonCode: 'DOM_NAVIGATED' });
  });
});
