import {
  DisplayGeometryError,
  convertPoint,
  convertRect,
  type DisplayGeometry,
  type ImageMapping,
  type ObservationProvider,
  type SpatialRect,
  type SpatialTarget,
} from '@wbfm/shared/schemas';
import type { ActionTargetGuardResult } from './action-target-guard';

/**
 * v7.10 Task 3：DesktopActionExecutor 通道选择（纯函数，TR-3.2/TR-3.3）。
 * 优先级：结构化动作（浏览器 DOM/ARIA、UIA Invoke）→ 稳定元素中心 →
 * 绑定当前 snapshotGeneration/geometryVersion 的坐标兜底。
 */

export type DesktopActionChannel =
  | 'structured-browser-dom'
  | 'structured-uia-invoke'
  | 'element-center'
  | 'coordinate';

export interface DesktopCoordinateBinding {
  snapshotGeneration: number;
  geometryVersion: number;
  displayId: string;
  scaleFactor: number;
  space?: 'physicalGlobal' | 'dipGlobal' | 'image';
  imageMapping?: ImageMapping;
  observedAt?: number;
}

export interface DesktopExecutionCapabilities {
  browserDom?: boolean;
  uiaInvoke?: boolean;
  elementCenter?: boolean;
  coordinate?: boolean;
}

export interface DesktopActionExecutionInput {
  toolName: string;
  args: Readonly<Record<string, unknown>>;
  target: SpatialTarget;
  guard: ActionTargetGuardResult;
  capabilities?: DesktopExecutionCapabilities;
  coordinateBinding?: DesktopCoordinateBinding | null;
}

export interface DesktopActionChannelPlan {
  channel: DesktopActionChannel;
  provider: ObservationProvider;
  targetId: string;
  observationGeneration: number;
  point: {
    x: number;
    y: number;
    space: 'physicalGlobal';
    displayId?: string;
    geometryVersion: number;
    scaleFactor?: number;
    snapshotGeneration: number;
  };
  coordinateBinding?: DesktopCoordinateBinding;
  reason: string;
}

export type DesktopActionPlanResult =
  | { ok: true; plan: DesktopActionChannelPlan }
  | { ok: false; reasonCode: string; message: string };

function fail(reasonCode: string, message: string): DesktopActionPlanResult {
  return { ok: false, reasonCode, message };
}

function pointInPhysicalRect(
  point: { x: number; y: number },
  rect: { x: number; y: number; width: number; height: number },
): boolean {
  return point.x >= rect.x && point.x <= rect.x + rect.width &&
    point.y >= rect.y && point.y <= rect.y + rect.height;
}

function convertTargetRectPhysical(rect: SpatialRect, display: DisplayGeometry | null, image?: ImageMapping) {
  if (rect.space === 'physicalGlobal') return rect;
  if (!display) throw new DisplayGeometryError('UNKNOWN_DISPLAY');
  return convertRect(rect, rect.space, 'physicalGlobal', display, image);
}

function coordsFromArgs(args: Readonly<Record<string, unknown>>): { x: number; y: number } | null {
  if (typeof args.x !== 'number' || typeof args.y !== 'number') return null;
  if (!Number.isFinite(args.x) || !Number.isFinite(args.y)) return null;
  return { x: args.x, y: args.y };
}

export function planDesktopActionExecution(
  input: DesktopActionExecutionInput,
): DesktopActionPlanResult {
  const { guard, target, toolName, args } = input;
  if (!guard.ok) return fail(guard.reasonCode, guard.message);
  if (guard.targetId !== target.targetId || guard.observationGeneration !== target.observationGeneration) {
    return fail('TARGET_GENERATION_MISMATCH', '目标代际与复核结果不一致');
  }
  const caps = input.capabilities ?? {};
  const basePoint = {
    x: guard.center.x,
    y: guard.center.y,
    space: 'physicalGlobal' as const,
    ...(guard.center.displayId ? { displayId: guard.center.displayId } : {}),
    geometryVersion: guard.center.geometryVersion ?? 0,
    ...(guard.center.scaleFactor !== undefined ? { scaleFactor: guard.center.scaleFactor } : {}),
    snapshotGeneration: guard.center.snapshotGeneration,
  };
  const browserStructured =
    guard.provider === 'browser-dom' &&
    (toolName === 'browser_click' || toolName === 'browser_type') &&
    caps.browserDom !== false;
  if (browserStructured) {
    return {
      ok: true,
      plan: {
        channel: 'structured-browser-dom',
        provider: guard.provider,
        targetId: guard.targetId,
        observationGeneration: guard.observationGeneration,
        point: basePoint,
        reason: '隔离浏览器 DOM/ARIA 结构化动作优先',
      },
    };
  }
  const uiaInvoke =
    guard.provider === 'uia' &&
    caps.uiaInvoke === true &&
    toolName === 'mouse_click' &&
    args.double !== true &&
    (args.button === undefined || args.button === 'left') &&
    (guard.kind === 'button' || guard.kind === 'link' || guard.kind === 'point');
  if (uiaInvoke) {
    return {
      ok: true,
      plan: {
        channel: 'structured-uia-invoke',
        provider: guard.provider,
        targetId: guard.targetId,
        observationGeneration: guard.observationGeneration,
        point: basePoint,
        reason: 'UIA Invoke 结构化动作优先',
      },
    };
  }

  const coords = coordsFromArgs(args);
  const atCenter = coords === null ||
    (Math.round(coords.x) === guard.center.x && Math.round(coords.y) === guard.center.y);
  if (caps.elementCenter !== false && atCenter) {
    return {
      ok: true,
      plan: {
        channel: 'element-center',
        provider: guard.provider,
        targetId: guard.targetId,
        observationGeneration: guard.observationGeneration,
        point: basePoint,
        reason: '使用稳定元素中心（物理全局坐标）',
      },
    };
  }
  if (caps.coordinate === false) {
    return fail('NO_EXECUTION_CHANNEL_AVAILABLE', '显式坐标兜底已禁用且无可用结构化/元素中心通道');
  }
  const binding = input.coordinateBinding ?? null;
  if (!binding) {
    return fail('COORDINATE_BINDING_REQUIRED', '坐标兜底必须提供 snapshotGeneration/geometryVersion 绑定');
  }
  const expectedGeneration = guard.center.snapshotGeneration;
  if (
    binding.snapshotGeneration !== expectedGeneration ||
    binding.geometryVersion !== basePoint.geometryVersion ||
    binding.displayId !== (basePoint.displayId ?? '') ||
    binding.scaleFactor !== (basePoint.scaleFactor ?? binding.scaleFactor)
  ) {
    return fail('COORDINATE_BINDING_STALE', '坐标绑定与当前目标快照/显示几何不一致（旧截图坐标不可执行）');
  }
  if (coords === null) {
    return fail('COORDINATE_REQUIRED', '坐标兜底缺少显式 x/y');
  }
  const space = binding.space ?? 'physicalGlobal';
  let physical: { x: number; y: number };
  try {
    if (space === 'physicalGlobal') {
      physical = coords;
    } else if (space === 'dipGlobal') {
      if (!guard.display) return fail('DISPLAY_UNAVAILABLE', '缺少显示器几何');
      physical = convertPoint(coords, 'dipGlobal', 'physicalGlobal', guard.display);
    } else {
      if (!binding.imageMapping || !guard.display) {
        return fail('IMAGE_COORDINATES_UNBOUND', '图像坐标缺少绑定映射');
      }
      if (binding.imageMapping.geometryVersion !== guard.display.geometryVersion) {
        return fail('COORDINATE_BINDING_STALE', '图像映射几何版本已过期');
      }
      physical = convertPoint(coords, 'image', 'physicalGlobal', guard.display, binding.imageMapping);
    }
    const rect = convertTargetRectPhysical(guard.rect, guard.display, binding.imageMapping);
    if (!pointInPhysicalRect(physical, rect)) {
      return fail('COORDINATE_OUTSIDE_TARGET', '坐标不在当前目标矩形内');
    }
  } catch (error) {
    if (error instanceof DisplayGeometryError) {
      if (error.code === 'GEOMETRY_STALE') return fail('COORDINATE_BINDING_STALE', '坐标几何版本已过期');
      return fail('DISPLAY_UNAVAILABLE', '坐标换算失败');
    }
    return fail('COORDINATE_CONVERSION_FAILED', '坐标换算异常');
  }
  if (![physical.x, physical.y].every(Number.isFinite)) {
    return fail('COORDINATE_CONVERSION_FAILED', '坐标换算结果非有限');
  }
  return {
    ok: true,
    plan: {
      channel: 'coordinate',
      provider: guard.provider,
      targetId: guard.targetId,
      observationGeneration: guard.observationGeneration,
      point: { ...basePoint, x: Math.round(physical.x), y: Math.round(physical.y) },
      coordinateBinding: { ...binding, space },
      reason: '绑定当前 snapshotGeneration/geometryVersion 的坐标兜底',
    },
  };
}
