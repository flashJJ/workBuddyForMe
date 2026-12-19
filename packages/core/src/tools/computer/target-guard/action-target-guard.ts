import {
  DisplayGeometryError,
  convertPoint,
  providerIdentitySchema,
  type DisplayGeometry,
  type DisplayGeometrySnapshot,
  type ImageMapping,
  type ObservationProvider,
  type ProviderIdentity,
  type SpatialRect,
  type SpatialTarget,
  type TargetKind,
} from '@wbfm/shared/schemas';
import type {
  ObservedActionTarget,
  TargetGuardFailureCode,
} from './action-target-types';

export { TARGET_GUARD_FAILURE_CODES, type TargetGuardFailureCode } from './action-target-types';

/**
 * v7.10 Task 3：执行前目标复核纯函数（TR-3.1/TR-3.3）。
 * v7.9 provider 的 actionable 恒 false（只读观察不产生写授权）；本模块在其只读身份/代际/TTL/前台/遮挡
 * 校验之上独立判定 v7.10 可执行性，任一不满足 fail-closed。
 */

export interface ActionTargetGuardInput {
  targetId: string;
  observationGeneration: number;
  registeredTarget?: SpatialTarget | null;
  providerIdentity?: ProviderIdentity | null;
  expectedRect?: SpatialRect | null;
  observed: ObservedActionTarget;
  displays?: DisplayGeometrySnapshot | null;
  imageMapping?: ImageMapping | null;
  toolName: string;
  now: number;
}

export interface ActionTargetGuardPoint {
  space: 'physicalGlobal';
  x: number;
  y: number;
  rawX: number;
  rawY: number;
  displayId?: string;
  geometryVersion?: number;
  scaleFactor?: number;
  snapshotGeneration: number;
}

export type ActionTargetGuardResult =
  | {
      ok: true;
      targetId: string;
      observationGeneration: number;
      provider: ObservationProvider;
      kind: TargetKind;
      rect: SpatialRect;
      display: DisplayGeometry | null;
      center: ActionTargetGuardPoint;
    }
  | { ok: false; reasonCode: TargetGuardFailureCode; message: string };

function fail(
  reasonCode: TargetGuardFailureCode,
  message: string,
): { ok: false; reasonCode: TargetGuardFailureCode; message: string } {
  return { ok: false, reasonCode, message };
}

function identityKey(identity: ProviderIdentity): string {
  return JSON.stringify(identity);
}

function sameIdentity(a: ProviderIdentity, b: ProviderIdentity): boolean {
  return identityKey(a) === identityKey(b);
}

function rectEqual(a: SpatialRect, b: SpatialRect): boolean {
  return (
    a.x === b.x && a.y === b.y && a.width === b.width && a.height === b.height &&
    a.space === b.space && a.displayId === b.displayId &&
    a.scaleFactor === b.scaleFactor && a.geometryVersion === b.geometryVersion
  );
}

function centerInside(center: { x: number; y: number }, bounds: { x: number; y: number; width: number; height: number }): boolean {
  return (
    center.x >= bounds.x && center.y >= bounds.y &&
    center.x <= bounds.x + bounds.width && center.y <= bounds.y + bounds.height
  );
}

function checkBrowser(identity: Extract<ProviderIdentity, { provider: 'browser-dom' }>, observed: ObservedActionTarget) {
  const browser = observed.browser;
  if (!browser) return fail('TARGET_RECHECK_INVALID', '缺少浏览器观察元数据');
  if (browser.runId !== identity.runId) return fail('TARGET_IDENTITY_MISMATCH', 'runId 不一致');
  if (browser.frameId !== identity.frameId) return fail('DOM_NAVIGATED', 'frameId 已变化');
  if (browser.pageGeneration !== identity.pageGeneration) return fail('DOM_NAVIGATED', '页面代际已变化');
  if (browser.elementRef !== identity.elementRef) return fail('ELEMENT_REF_INVALID', 'elementRef 不一致');
  return null;
}

export function evaluateActionTargetGuard(input: ActionTargetGuardInput): ActionTargetGuardResult {
  const { observed, now } = input;
  if (!Number.isFinite(now)) return fail('TARGET_RECHECK_INVALID', '无效时钟');
  const registered = input.registeredTarget ?? null;
  if (registered) {
    if (registered.targetId !== input.targetId) return fail('TARGET_NOT_FOUND', '目标 ID 不一致');
    if (registered.observationGeneration !== input.observationGeneration) {
      return fail('TARGET_GENERATION_MISMATCH', '目标代际已变化');
    }
    if (registered.expiresAt <= now) return fail('TARGET_EXPIRED', '目标 TTL 已过期');
    if (registered.verificationState !== 'verified') {
      return fail('TARGET_NOT_VERIFIED', '目标状态非 verified');
    }
  }
  const expectedIdentityRaw = registered?.providerIdentity ?? input.providerIdentity ?? null;
  const expectedRect = registered?.targetRect ?? input.expectedRect ?? null;
  if (!expectedIdentityRaw) return fail('TARGET_NOT_FOUND', '缺少目标身份');
  if (!expectedRect) return fail('TARGET_RECT_MISSING', '目标缺少可信矩形');
  const expectedIdentity = providerIdentitySchema.safeParse(expectedIdentityRaw);
  const observedIdentity = providerIdentitySchema.safeParse(observed.providerIdentity);
  if (!expectedIdentity.success || !observedIdentity.success) {
    return fail('TARGET_IDENTITY_MISMATCH', '目标身份结构非法');
  }
  if (!sameIdentity(expectedIdentity.data, observedIdentity.data)) {
    return fail('TARGET_IDENTITY_MISMATCH', '目标身份不一致');
  }
  const identity = expectedIdentity.data;
  if (registered && registered.kind !== observed.kind) {
    return fail('TARGET_RECHECK_INVALID', '目标类型已变化');
  }
  if (!Number.isFinite(observed.observedAt) || observed.expiresAt <= now) {
    return fail('TARGET_EXPIRED', '重新观察结果已过期');
  }
  if (!observed.visible) return fail('TARGET_NOT_VISIBLE', '目标不可见');
  if (observed.disabled === true) return fail('TARGET_DISABLED', '目标已禁用');
  if (observed.occlusion !== undefined && observed.occlusion !== 'visible') {
    return fail('TARGET_OCCLUDED', `目标被遮挡（${observed.occlusion}）`);
  }
  const windowState = observed.windowState ?? 'unknown';
  if (windowState === 'closed') return fail('WINDOW_NOT_AVAILABLE', '目标窗口已关闭');
  if (windowState === 'minimized') return fail('WINDOW_MINIMIZED', '目标窗口已最小化');
  if (identity.provider === 'uia') {
    if (windowState !== 'normal') return fail('WINDOW_NOT_AVAILABLE', '目标窗口状态未知');
    if (input.toolName !== 'window_focus' && observed.foreground !== true) {
      return fail('WINDOW_NOT_FOREGROUND', '目标窗口不在前台');
    }
  } else if (identity.provider === 'browser-dom') {
    if (observed.foreground === false) return fail('WINDOW_NOT_FOREGROUND', '隔离浏览器不在前台');
    const browserFailure = checkBrowser(identity, observed);
    if (browserFailure) return browserFailure;
  } else {
    return fail('UNSUPPORTED_PROVIDER', `不支持的 provider：${identity.provider}`);
  }

  const rect = observed.rect;
  if (!rect || rect.space === 'image' && !input.imageMapping) {
    if (rect?.space === 'image') return fail('IMAGE_COORDINATES_UNBOUND', '图像坐标缺少绑定映射');
    return fail('TARGET_RECT_MISSING', '重新观察缺少可信矩形');
  }
  if (expectedRect.displayId !== rect.displayId) return fail('DISPLAY_CHANGED', '目标显示器已变化');
  if (expectedRect.geometryVersion !== rect.geometryVersion) {
    return fail('GEOMETRY_VERSION_MISMATCH', '显示几何版本已变化');
  }
  if (expectedRect.scaleFactor !== rect.scaleFactor) {
    return fail('DISPLAY_SCALE_MISMATCH', '显示器缩放比已变化');
  }
  if (!rectEqual(expectedRect, rect)) return fail('TARGET_RECT_CHANGED', '目标矩形已移动或缩放');

  const snapshot = input.displays ?? null;
  if (snapshot && snapshot.geometryVersion !== rect.geometryVersion) {
    return fail('GEOMETRY_VERSION_MISMATCH', '当前 DisplayGeometry 版本已变化');
  }
  const display = snapshot?.displays.find((item) => item.displayId === rect.displayId) ?? null;
  if (snapshot && !display) return fail('DISPLAY_CHANGED', '当前显示器快照不存在目标显示');
  if (display) {
    if (display.geometryVersion !== rect.geometryVersion) {
      return fail('GEOMETRY_VERSION_MISMATCH', '显示器几何版本不匹配');
    }
    if (display.scaleFactor !== rect.scaleFactor) {
      return fail('DISPLAY_SCALE_MISMATCH', '显示器 scaleFactor 不匹配');
    }
  }
  if (rect.space !== 'physicalGlobal' && !display) {
    return fail('DISPLAY_UNAVAILABLE', '缺少显示器几何，无法换算至物理坐标');
  }
  const rawCenter = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  let physical: { x: number; y: number };
  try {
    if (rect.space === 'physicalGlobal') {
      if (display && !centerInside(rawCenter, display.boundsPhysical)) {
        return fail('OUTSIDE_DISPLAY', '目标中心不在目标显示器内');
      }
      physical = rawCenter;
    } else if (rect.space === 'dipGlobal') {
      if (!display) return fail('DISPLAY_UNAVAILABLE', '缺少显示器几何');
      if (!centerInside(rawCenter, display.boundsDip)) {
        return fail('OUTSIDE_DISPLAY', '目标中心不在目标显示器内');
      }
      physical = convertPoint(rawCenter, 'dipGlobal', 'physicalGlobal', display);
    } else if (rect.space === 'physicalInDisplay') {
      if (!display) return fail('DISPLAY_UNAVAILABLE', '缺少显示器几何');
      const local = display.boundsPhysical;
      if (!centerInside(rawCenter, { x: 0, y: 0, width: local.width, height: local.height })) {
        return fail('OUTSIDE_DISPLAY', '目标中心不在目标显示器内');
      }
      physical = convertPoint(rawCenter, 'physicalInDisplay', 'physicalGlobal', display);
    } else {
      const mapping = input.imageMapping;
      if (!mapping || !display) return fail('IMAGE_COORDINATES_UNBOUND', '图像坐标缺少绑定映射');
      if (mapping.geometryVersion !== display.geometryVersion) {
        return fail('GEOMETRY_VERSION_MISMATCH', '图像映射几何版本不匹配');
      }
      physical = convertPoint(rawCenter, 'image', 'physicalGlobal', display, mapping);
    }
  } catch (error) {
    if (error instanceof DisplayGeometryError) {
      if (error.code === 'GEOMETRY_STALE') return fail('GEOMETRY_VERSION_MISMATCH', '坐标几何版本过期');
      if (error.code === 'INVALID_IMAGE_MAPPING') return fail('IMAGE_COORDINATES_UNBOUND', '图像映射非法');
      return fail('DISPLAY_UNAVAILABLE', '显示器坐标换算失败');
    }
    return fail('TARGET_RECHECK_INVALID', '坐标换算异常');
  }
  if (![physical.x, physical.y].every(Number.isFinite)) {
    return fail('TARGET_RECHECK_INVALID', '换算后坐标非有限');
  }
  const x = Math.round(physical.x);
  const y = Math.round(physical.y);
  return {
    ok: true,
    targetId: input.targetId,
    observationGeneration: input.observationGeneration,
    provider: identity.provider,
    kind: observed.kind,
    rect,
    display,
    center: {
      space: 'physicalGlobal',
      x,
      y,
      rawX: physical.x,
      rawY: physical.y,
      ...(rect.displayId ? { displayId: rect.displayId } : {}),
      geometryVersion: rect.geometryVersion,
      scaleFactor: rect.scaleFactor,
      snapshotGeneration: registered?.observationGeneration ?? input.observationGeneration,
    },
  };
}


