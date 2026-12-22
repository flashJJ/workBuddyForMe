import { describe, expect, it, vi } from 'vitest';
import {
  executeDesktopAction,
  planDesktopActionExecution,
  type DesktopCoordinateBinding,
} from '../desktop-action-executor';
import {
  DISPLAY_ID,
  GEOMETRY_VERSION,
  SCALE,
  makeBrowserTarget,
  makeTarget,
} from './target-guard-fixtures';
import { browserGuard, makeGuard } from './executor-test-helpers';

const validBinding: DesktopCoordinateBinding = {
  snapshotGeneration: 2,
  geometryVersion: GEOMETRY_VERSION,
  displayId: DISPLAY_ID,
  scaleFactor: SCALE,
  space: 'physicalGlobal',
};

describe('v7.10 Task 3 TR-3.2：动作通道优先级与结构化失败不自动退化', () => {
  it('优先级：结构化浏览器 DOM/ARIA → 元素中心 → 坐标兜底', () => {
    const target = makeBrowserTarget();
    const guard = browserGuard();
    const structured = planDesktopActionExecution({
      toolName: 'browser_click', args: { selector: '#ok' }, target, guard,
    });
    expect(structured).toMatchObject({ ok: true, plan: { channel: 'structured-browser-dom', targetId: 'target-b' } });
    const center = planDesktopActionExecution({
      toolName: 'browser_click', args: { selector: '#ok' }, target, guard,
      capabilities: { browserDom: false },
    });
    expect(center).toMatchObject({
      ok: true,
      plan: { channel: 'element-center', point: { x: -1760, y: 120, space: 'physicalGlobal' } },
    });
    const coord = planDesktopActionExecution({
      toolName: 'browser_click',
      args: { selector: '#ok', x: -1790, y: 110 },
      target,
      guard,
      capabilities: { browserDom: false, elementCenter: false },
      coordinateBinding: validBinding,
    });
    expect(coord).toMatchObject({
      ok: true, plan: { channel: 'coordinate', point: { x: -1790, y: 110 } },
    });
  });

  it('UIA 目标：UIA Invoke 优先；double/右键不使用 Invoke 而降级元素中心', () => {
    const target = makeTarget();
    const guard = makeGuard();
    expect(planDesktopActionExecution({
      toolName: 'mouse_click', args: { x: -1760, y: 120 }, target, guard,
      capabilities: { uiaInvoke: true },
    })).toMatchObject({ ok: true, plan: { channel: 'structured-uia-invoke' } });
    expect(planDesktopActionExecution({
      toolName: 'mouse_click', args: { x: -1760, y: 120, double: true }, target, guard,
      capabilities: { uiaInvoke: true },
    })).toMatchObject({ ok: true, plan: { channel: 'element-center' } });
    expect(planDesktopActionExecution({
      toolName: 'mouse_click', args: { x: -1760, y: 120 }, target, guard,
    })).toMatchObject({ ok: true, plan: { channel: 'element-center' } });
  });

  it('结构化通道执行失败默认停止，不调用元素中心/坐标端口', async () => {
    const target = makeBrowserTarget();
    const guard = browserGuard();
    const invokeBrowserDom = vi.fn(async () => ({ ok: false, reasonCode: 'DOM_CLICK_FAILED' }));
    const invokeElementCenter = vi.fn(async () => ({ ok: true }));
    const invokeCoordinate = vi.fn(async () => ({ ok: true }));
    const result = await executeDesktopAction({
      toolName: 'browser_click', args: { selector: '#ok' }, target, guard,
      ports: { invokeBrowserDom, invokeElementCenter, invokeCoordinate },
    });
    expect(result).toMatchObject({
      ok: false, channel: 'structured-browser-dom', reasonCode: 'DOM_CLICK_FAILED',
    });
    expect(result.fallbackUsed).toBeUndefined();
    expect(invokeBrowserDom).toHaveBeenCalledTimes(1);
    expect(invokeElementCenter).not.toHaveBeenCalled();
    expect(invokeCoordinate).not.toHaveBeenCalled();
  });

  it('结构化失败仅当显式允许且重新只读复核通过时降级元素中心；复核失败则停止', async () => {
    const target = makeBrowserTarget();
    const guard = browserGuard();
    const invokeBrowserDom = vi.fn(async () => ({ ok: false, reasonCode: 'DOM_CLICK_FAILED' }));
    const invokeElementCenter = vi.fn(async () => ({ ok: true }));
    const recheckOk = vi.fn(async () => ({ ok: true as const, target, guard }));
    const fallback = await executeDesktopAction({
      toolName: 'browser_click', args: { selector: '#ok' }, target, guard,
      ports: { invokeBrowserDom, invokeElementCenter },
      allowFallbackAfterStructuredFailure: true,
      recheckAfterStructuredFailure: recheckOk,
    });
    expect(fallback).toMatchObject({
      ok: true, channel: 'element-center', fallbackUsed: true,
    });
    expect(recheckOk).toHaveBeenCalledTimes(1);
    expect(invokeElementCenter).toHaveBeenCalledTimes(1);

    const invokeElementCenter2 = vi.fn(async () => ({ ok: true }));
    const recheckFail = vi.fn(async () => ({ ok: false as const, reasonCode: 'TARGET_RECT_CHANGED' }));
    const stopped = await executeDesktopAction({
      toolName: 'browser_click', args: { selector: '#ok' }, target, guard,
      ports: { invokeBrowserDom, invokeElementCenter: invokeElementCenter2 },
      allowFallbackAfterStructuredFailure: true,
      recheckAfterStructuredFailure: recheckFail,
    });
    expect(stopped).toMatchObject({ ok: false, reasonCode: 'TARGET_RECT_CHANGED' });
    expect(invokeElementCenter2).not.toHaveBeenCalled();
  });

  it('执行端口调用顺序与稳定元素中心结果', async () => {
    const target = makeTarget();
    const guard = makeGuard();
    const invokeElementCenter = vi.fn(async () => ({ ok: true }));
    const invokeCoordinate = vi.fn(async () => ({ ok: true }));
    const ok = await executeDesktopAction({
      toolName: 'mouse_click', args: { x: -1760, y: 120 }, target, guard,
      ports: { invokeElementCenter, invokeCoordinate },
    });
    expect(ok).toMatchObject({
      ok: true,
      channel: 'element-center',
      plan: { point: { x: -1760, y: 120, space: 'physicalGlobal', displayId: DISPLAY_ID } },
    });
    expect(invokeElementCenter).toHaveBeenCalledTimes(1);
    expect(invokeCoordinate).not.toHaveBeenCalled();
    const missing = await executeDesktopAction({
      toolName: 'mouse_click', args: { x: -1760, y: 120 }, target, guard, ports: {},
    });
    expect(missing).toMatchObject({ ok: false, reasonCode: 'CHANNEL_PORT_UNAVAILABLE' });
  });
});
