import { describe, expect, it, vi } from 'vitest';
import type { ImageMapping, SpatialRect } from '@wbfm/shared/schemas';
import { evaluateActionTargetGuard, type ActionTargetGuardResult } from '../action-target-guard';
import {
  executeDesktopAction,
  planDesktopActionExecution,
  type DesktopCoordinateBinding,
} from '../desktop-action-executor';
import {
  DISPLAY_ID,
  GEOMETRY_VERSION,
  NOW,
  SCALE,
  dipRect,
  display,
  displaysSnapshot,
  makeObserved,
  makeTarget,
  physicalRect,
} from './target-guard-fixtures';
import { makeGuard } from './executor-test-helpers';

const validBinding: DesktopCoordinateBinding = {
  snapshotGeneration: 2,
  geometryVersion: GEOMETRY_VERSION,
  displayId: DISPLAY_ID,
  scaleFactor: SCALE,
  space: 'physicalGlobal',
};

describe('v7.10 Task 3 TR-3.1/TR-3.3：坐标兜底绑定、旧截图坐标与跨屏转换', () => {
  it('坐标兜底必须携带匹配当前 snapshotGeneration/geometryVersion 的绑定', () => {
    const target = makeTarget();
    const guard = makeGuard();
    const base = {
      toolName: 'mouse_click',
      args: { x: -1790, y: 110 },
      target,
      guard,
      capabilities: { elementCenter: false },
    };
    expect(planDesktopActionExecution(base)).toMatchObject({
      ok: false, reasonCode: 'COORDINATE_BINDING_REQUIRED',
    });
    for (const patch of [
      { snapshotGeneration: 1 },
      { geometryVersion: 6 },
      { displayId: 'D2' },
      { scaleFactor: 1.5 },
    ]) {
      expect(planDesktopActionExecution({
        ...base, coordinateBinding: { ...validBinding, ...patch },
      }), JSON.stringify(patch)).toMatchObject({ ok: false, reasonCode: 'COORDINATE_BINDING_STALE' });
    }
    expect(planDesktopActionExecution({
      ...base, args: { x: -1700, y: 120 }, coordinateBinding: validBinding,
    })).toMatchObject({ ok: false, reasonCode: 'COORDINATE_OUTSIDE_TARGET' });
    const ok = planDesktopActionExecution({ ...base, coordinateBinding: validBinding });
    expect(ok).toMatchObject({
      ok: true, plan: { channel: 'coordinate', point: { x: -1790, y: 110 } },
    });
  });

  it('目标矩形变化时旧坐标直接阻止（不执行任何端口）', async () => {
    const target = makeTarget();
    const badGuard = evaluateActionTargetGuard({
      targetId: 'target-1', observationGeneration: 2, registeredTarget: target,
      observed: makeObserved({ rect: { ...physicalRect, x: -1790 } }),
      displays: displaysSnapshot, toolName: 'mouse_click', now: NOW,
    });
    expect(badGuard).toMatchObject({ ok: false, reasonCode: 'TARGET_RECT_CHANGED' });
    const invokeElementCenter = vi.fn(async () => ({ ok: true }));
    const invokeCoordinate = vi.fn(async () => ({ ok: true }));
    const result = await executeDesktopAction({
      toolName: 'mouse_click', args: { x: -1790, y: 110 }, target, guard: badGuard,
      coordinateBinding: validBinding,
      ports: { invokeElementCenter, invokeCoordinate },
    });
    expect(result).toMatchObject({ ok: false, channel: 'none', reasonCode: 'TARGET_RECT_CHANGED' });
    expect(invokeElementCenter).not.toHaveBeenCalled();
    expect(invokeCoordinate).not.toHaveBeenCalled();
  });

  it('DIP 目标在跨屏负原点/scaleFactor 下按 v7.7 换算；scaleFactor 不匹配拒绝', () => {
    const dipTarget = makeTarget({ targetRect: dipRect });
    const guard = evaluateActionTargetGuard({
      targetId: 'target-1', observationGeneration: 2, registeredTarget: dipTarget,
      observed: makeObserved({ rect: dipRect }), displays: displaysSnapshot,
      toolName: 'mouse_click', now: NOW,
    });
    expect(guard).toMatchObject({ ok: true, center: { x: -1760, y: 220 } });
    const center = planDesktopActionExecution({
      toolName: 'mouse_click', args: { x: -1760, y: 220 }, target: dipTarget,
      guard: guard as Extract<ActionTargetGuardResult, { ok: true }>,
    });
    expect(center).toMatchObject({
      ok: true, plan: { channel: 'element-center', point: { x: -1760, y: 220, displayId: DISPLAY_ID } },
    });
    const coordinate = planDesktopActionExecution({
      toolName: 'mouse_click', args: { x: -890, y: 105 }, target: dipTarget,
      guard: guard as Extract<ActionTargetGuardResult, { ok: true }>,
      capabilities: { elementCenter: false },
      coordinateBinding: {
        snapshotGeneration: 2, geometryVersion: GEOMETRY_VERSION, displayId: DISPLAY_ID,
        scaleFactor: SCALE, space: 'dipGlobal',
      },
    });
    expect(coordinate).toMatchObject({
      ok: true, plan: { channel: 'coordinate', point: { x: -1780, y: 210 } },
    });
    const wrongScale = evaluateActionTargetGuard({
      targetId: 'target-1', observationGeneration: 2, registeredTarget: dipTarget,
      observed: makeObserved({ rect: dipRect }),
      displays: { ...displaysSnapshot, displays: [{ ...display, scaleFactor: 1.5 }] },
      toolName: 'mouse_click', now: NOW,
    });
    expect(wrongScale).toMatchObject({ ok: false, reasonCode: 'DISPLAY_SCALE_MISMATCH' });
  });

  it('图像坐标兜底按 v7.7 映射转换后再校验是否位于目标矩形内', () => {
    const imageDisplay = {
      geometryVersion: GEOMETRY_VERSION,
      observedAt: 1_000,
      displays: [{
        ...display,
        boundsPhysical: { x: 0, y: 0, width: 1000, height: 1000 },
        boundsDip: { x: 0, y: 0, width: 1000, height: 1000 },
        scaleFactor: 1,
      }],
    };
    const imageMapping: ImageMapping = {
      imageWidth: 500, imageHeight: 500, sourceRect: { x: 100, y: 50, width: 250, height: 250 },
      imageScale: 2, geometryVersion: GEOMETRY_VERSION,
    };
    const imageRect: SpatialRect = {
      space: 'image', x: 200, y: 200, width: 100, height: 100,
      displayId: DISPLAY_ID, scaleFactor: 1, geometryVersion: GEOMETRY_VERSION, observedAt: 1_000,
      imageWidth: 500, imageHeight: 500, sourceRect: imageMapping.sourceRect,
    };
    const target = makeTarget({ targetRect: imageRect });
    const guard = evaluateActionTargetGuard({
      targetId: 'target-1', observationGeneration: 2, registeredTarget: target,
      observed: makeObserved({ rect: imageRect }), displays: imageDisplay,
      imageMapping, toolName: 'mouse_click', now: NOW,
    });
    expect(guard).toMatchObject({ ok: true, center: { x: 225, y: 175 } });
    const plan = planDesktopActionExecution({
      toolName: 'mouse_click', args: { x: 210, y: 210 }, target,
      guard: guard as Extract<ActionTargetGuardResult, { ok: true }>,
      capabilities: { elementCenter: false },
      coordinateBinding: {
        snapshotGeneration: 2, geometryVersion: GEOMETRY_VERSION, displayId: DISPLAY_ID,
        scaleFactor: 1, space: 'image', imageMapping,
      },
    });
    expect(plan).toMatchObject({
      ok: true, plan: { channel: 'coordinate', point: { x: 205, y: 155 } },
    });
  });
});
