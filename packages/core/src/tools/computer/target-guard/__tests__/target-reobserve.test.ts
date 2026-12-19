import { describe, expect, it, vi } from 'vitest';
import type { BrowserObserveResponse, UiaElement, WindowInfo } from '@wbfm/shared/schemas';
import {
  createBrowserTargetReobservePort,
  createUiaTargetReobservePort,
} from '../target-reobserve';
import {
  NOW,
  browserIdentity,
  physicalRect,
  uiaIdentity,
} from './target-guard-fixtures';

function makeUiaSource(options: {
  window?: Partial<WindowInfo> | null;
  element?: Partial<UiaElement> | null;
  elements?: UiaElement[];
  payload?: Record<string, unknown>;
  throwCode?: string;
} = {}) {
  const baseWindow: WindowInfo = {
    handle: '100',
    title: 'App',
    processName: 'app',
    processId: 42,
    rect: { x: -1800, y: 100, width: 400, height: 300 },
    spatialRect: physicalRect,
    isForeground: true,
    isMinimized: false,
    ...(options.window ?? {}),
  };
  const baseElement: UiaElement = {
    name: 'OK',
    controlType: 'Button',
    automationId: 'ok',
    runtimeId: 'RuntimeId:btn-1',
    processId: 42,
    windowHandle: '100',
    rect: { x: -1800, y: 100, width: 80, height: 40 },
    spatialRect: physicalRect,
    interactable: true,
    occlusion: 'visible',
    ...(options.element ?? {}),
  };
  const elements = options.elements ?? (options.element === null ? [] : [baseElement]);
  const windowList = vi.fn(async () => {
    if (options.throwCode) {
      const error = new Error(options.throwCode) as Error & { code?: string };
      error.code = options.throwCode;
      throw error;
    }
    return { windows: options.window === null ? [] : [baseWindow] };
  });
  const uiaList = vi.fn(async () => ({
    windowTitle: 'App',
    windowHandle: '100',
    totalNodes: elements.length,
    elements,
    ...(options.payload ?? {}),
  }));
  return { windowList, uiaList };
}

function uiaRequest(overrides: Partial<Parameters<ReturnType<typeof createUiaTargetReobservePort>>[0]> = {}) {
  return {
    providerIdentity: uiaIdentity,
    targetId: 'target-1',
    targetKind: 'button' as const,
    expectedGeneration: 2,
    toolName: 'mouse_click',
    now: NOW,
    ttlMs: 2_000,
    ...overrides,
  };
}

function makeBrowserSource(response: Partial<BrowserObserveResponse> = {}) {
  const browserObserve = vi.fn(async (): Promise<BrowserObserveResponse> => ({
    ok: true,
    domain: 'example.com',
    urlHash: 'h'.repeat(64),
    frameId: 'frame-1',
    pageGeneration: 3,
    scroll: { x: 0, y: 0 },
    coordinateMapping: 'screen',
    elements: [{
      elementRef: 'el-5',
      role: 'button',
      name: 'OK',
      rect: { x: 10, y: 10, width: 80, height: 40 },
      visible: true,
      disabled: false,
      spatialRect: physicalRect,
    }],
    ...response,
  }));
  return { browserObserve };
}

describe('v7.10 Task 3：v7.9 只读目标复核端口（不激活/不点击/不写 registry）', () => {
  it('UIA 端口只调用 windowList + uiaList，返回身份/矩形/前台/遮挡/可见性', async () => {
    const source = makeUiaSource();
    const port = createUiaTargetReobservePort(source);
    const result = await port(uiaRequest());
    expect(result).toMatchObject({
      ok: true,
      snapshot: {
        providerIdentity: uiaIdentity,
        kind: 'button',
        verificationState: 'verified',
        rect: physicalRect,
        visible: true,
        foreground: true,
        windowState: 'normal',
        occlusion: 'visible',
        disabled: false,
        observedAt: NOW,
        expiresAt: NOW + 2_000,
      },
    });
    expect(source.windowList).toHaveBeenCalledTimes(1);
    expect(source.uiaList).toHaveBeenCalledWith({ windowHandle: '100', maxNodes: 500 }, undefined);
    expect(Object.keys(source).sort()).toEqual(['uiaList', 'windowList']);
  });

  it('UIA 窗口关闭/最小化/PID 不符/权限错误/截断/自绘/目标缺失/多义均 fail-closed', async () => {
    const closed = await createUiaTargetReobservePort(makeUiaSource({ window: null }))(uiaRequest());
    expect(closed).toMatchObject({ ok: false, reasonCode: 'WINDOW_NOT_AVAILABLE' });
    const minimized = await createUiaTargetReobservePort(makeUiaSource({ window: { isMinimized: true } }))(uiaRequest());
    expect(minimized).toMatchObject({ ok: false, reasonCode: 'WINDOW_MINIMIZED' });
    const pid = await createUiaTargetReobservePort(makeUiaSource({ window: { processId: 99 } }))(uiaRequest());
    expect(pid).toMatchObject({ ok: false, reasonCode: 'TARGET_IDENTITY_MISMATCH' });
    const permission = await createUiaTargetReobservePort(makeUiaSource({ throwCode: 'uia_permission_denied' }))(uiaRequest());
    expect(permission).toMatchObject({ ok: false, reasonCode: 'TARGET_RECHECK_INVALID' });
    const truncated = await createUiaTargetReobservePort(makeUiaSource({ payload: { truncated: true } }))(uiaRequest());
    expect(truncated).toMatchObject({ ok: false, reasonCode: 'TARGET_RECHECK_INVALID' });
    const custom = await createUiaTargetReobservePort(makeUiaSource({ payload: { customDrawn: true } }))(uiaRequest());
    expect(custom).toMatchObject({ ok: false, reasonCode: 'TARGET_NOT_VERIFIED' });
    const missing = await createUiaTargetReobservePort(makeUiaSource({ element: { runtimeId: 'RuntimeId:other' } }))(uiaRequest());
    expect(missing).toMatchObject({ ok: false, reasonCode: 'TARGET_NOT_FOUND' });
    const ambiguousSource = makeUiaSource();
    const original = await ambiguousSource.uiaList();
    ambiguousSource.uiaList.mockResolvedValue({
      ...original,
      elements: [...original.elements, { ...original.elements[0]! }],
    });
    expect(await createUiaTargetReobservePort(ambiguousSource)(uiaRequest()))
      .toMatchObject({ ok: false, reasonCode: 'TARGET_IDENTITY_MISMATCH' });
  });

  it('UIA 遮挡/离屏/禁用/非前台降级或标记，window kind 仅走 windowList', async () => {
    const occluded = await createUiaTargetReobservePort(
      makeUiaSource({ element: { occlusion: 'partial' } }),
    )(uiaRequest());
    expect(occluded).toMatchObject({
      ok: true, snapshot: { occlusion: 'partial', verificationState: 'unverified', visible: true },
    });
    const offscreen = await createUiaTargetReobservePort(
      makeUiaSource({ element: { isOffscreen: true } }),
    )(uiaRequest());
    expect(offscreen).toMatchObject({ ok: true, snapshot: { visible: false, verificationState: 'unverified' } });
    const disabled = await createUiaTargetReobservePort(
      makeUiaSource({ element: { interactable: false } }),
    )(uiaRequest());
    expect(disabled).toMatchObject({ ok: true, snapshot: { disabled: true } });

    const windowSource = makeUiaSource();
    const windowResult = await createUiaTargetReobservePort(windowSource)(uiaRequest({
      providerIdentity: { provider: 'uia', windowHandle: '100', processId: 42, uiaPath: 'window' },
      targetKind: 'window',
    }));
    expect(windowResult).toMatchObject({
      ok: true, snapshot: { kind: 'window', rect: physicalRect, foreground: true },
    });
    expect(windowSource.uiaList).not.toHaveBeenCalled();
  });

  it('浏览器 DOM 端口只调用 browserObserve：导航/DOM 变更/元素失效/隐藏/映射降级', async () => {
    const source = makeBrowserSource();
    const port = createBrowserTargetReobservePort(source);
    const request = {
      providerIdentity: browserIdentity,
      targetId: 'target-b',
      targetKind: 'button' as const,
      expectedGeneration: 2,
      toolName: 'browser_click',
      now: NOW,
      ttlMs: 1_000,
    };
    const ok = await port(request);
    expect(ok).toMatchObject({
      ok: true,
      snapshot: {
        providerIdentity: browserIdentity,
        verificationState: 'verified',
        rect: physicalRect,
        visible: true,
        browser: {
          runId: 'run-1', frameId: 'frame-1', pageGeneration: 3, elementRef: 'el-5',
          coordinateMapping: 'screen',
        },
        windowState: 'unknown',
        expiresAt: NOW + 1_000,
      },
    });
    expect(source.browserObserve).toHaveBeenCalledWith(
      { runId: 'run-1', maxElements: 200 },
      undefined,
    );
    expect(Object.keys(source)).toEqual(['browserObserve']);

    const navigated = await createBrowserTargetReobservePort(makeBrowserSource({ pageGeneration: 4 }))(request);
    expect(navigated).toMatchObject({ ok: false, reasonCode: 'DOM_NAVIGATED' });
    const frame = await createBrowserTargetReobservePort(makeBrowserSource({ frameId: 'frame-2' }))(request);
    expect(frame).toMatchObject({ ok: false, reasonCode: 'DOM_NAVIGATED' });
    const missing = await createBrowserTargetReobservePort(makeBrowserSource({ elements: [] }))(request);
    expect(missing).toMatchObject({ ok: false, reasonCode: 'ELEMENT_REF_INVALID' });
    const hidden = await createBrowserTargetReobservePort(makeBrowserSource({
      elements: [{
        elementRef: 'el-5', role: 'button', name: 'OK', rect: { x: 1, y: 1, width: 10, height: 10 },
        visible: false, disabled: true, spatialRect: null,
      }],
    }))(request);
    expect(hidden).toMatchObject({ ok: true, snapshot: { visible: false, disabled: true, rect: null } });
    const domOnly = await createBrowserTargetReobservePort(makeBrowserSource({
      coordinateMapping: 'dom-only',
      elements: [{
        elementRef: 'el-5', role: 'button', name: 'OK', rect: { x: 1, y: 1, width: 10, height: 10 },
        visible: true, spatialRect: null,
      }],
    }))(request);
    expect(domOnly).toMatchObject({
      ok: true, snapshot: { rect: null, verificationState: 'unverified' },
    });
    const failed = await createBrowserTargetReobservePort(makeBrowserSource({ ok: false }))(request);
    expect(failed).toMatchObject({ ok: false, reasonCode: 'TARGET_RECHECK_INVALID' });
  });
});
