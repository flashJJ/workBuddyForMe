import type { DisplayGeometry } from '@wbfm/shared/schemas';
import type { Point, Rect } from './display-geometry-math';

export function rectContainsPoint(rect: Rect, point: Point): boolean {
  return point.x >= rect.x && point.y >= rect.y
    && point.x < rect.x + rect.width && point.y < rect.y + rect.height;
}

/** 同名/重叠区域按面积最小者优先，避免主屏包围盒错误抢走负坐标副屏目标。 */
export function displayContainingPhysicalPoint(
  point: Point,
  displays: readonly DisplayGeometry[],
): DisplayGeometry | null {
  const matches = displays.filter((display) => rectContainsPoint(display.boundsPhysical, point));
  matches.sort((a, b) => a.boundsPhysical.width * a.boundsPhysical.height
    - b.boundsPhysical.width * b.boundsPhysical.height);
  return matches[0] ?? null;
}
