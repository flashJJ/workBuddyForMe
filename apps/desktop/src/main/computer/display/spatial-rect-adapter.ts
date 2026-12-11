import type { DisplayGeometry, SpatialRect, UiaElement, WindowInfo } from '@wbfm/shared/schemas';
import { displayContainingPhysicalPoint } from './display-lookup';


/** PowerShell UIA / Win32 窗口矩形按物理全局像素解释；无法确定显示器时 fail-closed。 */
export function adaptPhysicalRect(
  rect: { x: number; y: number; width: number; height: number },
  displays: readonly DisplayGeometry[],
  geometryVersion: number,
  observedAt: number,
): SpatialRect | null {
  const center = { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  const display = displayContainingPhysicalPoint(center, displays);
  if (!display || display.geometryVersion !== geometryVersion) return null;
  const left = rect.x;
  const right = rect.x + rect.width;
  const top = rect.y;
  const bottom = rect.y + rect.height;
  const inside = display.boundsPhysical;
  // 跨屏矩形不能伪称属于单一显示器；要求整体落在该屏内才标一个 displayId。
  if (left < inside.x || top < inside.y
    || right > inside.x + inside.width || bottom > inside.y + inside.height) return null;
  return {
    ...rect,
    space: 'physicalGlobal',
    displayId: display.displayId,
    scaleFactor: display.scaleFactor,
    geometryVersion,
    observedAt,
  };
}

export interface SpatialUiaElement extends UiaElement {
  spatialRect: SpatialRect | null;
}

export function adaptUiaElements(
  elements: readonly UiaElement[],
  displays: readonly DisplayGeometry[],
  geometryVersion: number,
  observedAt: number,
): SpatialUiaElement[] {
  return elements.map((element) => ({
    ...element,
    spatialRect: adaptPhysicalRect(element.rect, displays, geometryVersion, observedAt),
  }));
}

export interface SpatialWindowInfo extends WindowInfo {
  spatialRect: SpatialRect | null;
}

export function adaptWindows(
  windows: readonly WindowInfo[],
  displays: readonly DisplayGeometry[],
  geometryVersion: number,
  observedAt: number,
): SpatialWindowInfo[] {
  return windows.map((window) => ({
    ...window,
    spatialRect: adaptPhysicalRect(window.rect, displays, geometryVersion, observedAt),
  }));
}
