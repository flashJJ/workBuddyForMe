import type { DisplayGeometry, ImageCoordinateMetadata, SpatialPoint, SpatialRect } from './geometry';

/** v7.7：物理全局、显示器内物理、DIP 全局与图像坐标的唯一换算入口（v7.10 Task 3 共用）。 */

export interface Point { x: number; y: number }
export interface Rect { x: number; y: number; width: number; height: number }

export interface ImageMapping extends ImageCoordinateMetadata {
  /** 成品图像素 / 源物理像素。 */
  imageScale: number;
  /** 调用方必须提供，避免把旧裁剪字段误当完整图像几何。 */
  geometryVersion: number;
}

export type GeometryErrorCode = 'UNKNOWN_DISPLAY' | 'GEOMETRY_STALE' | 'OUTSIDE_DISPLAY' | 'INVALID_IMAGE_MAPPING';

export class DisplayGeometryError extends Error {
  constructor(readonly code: GeometryErrorCode) {
    super(code);
    this.name = 'DisplayGeometryError';
  }
}

export function assertGeometry(display: DisplayGeometry, geometryVersion?: number): void {
  if (geometryVersion !== undefined && display.geometryVersion !== geometryVersion) {
    throw new DisplayGeometryError('GEOMETRY_STALE');
  }
}

export function physicalGlobalToDisplay(point: Point, display: DisplayGeometry): Point {
  return { x: point.x - display.boundsPhysical.x, y: point.y - display.boundsPhysical.y };
}

export function physicalDisplayToGlobal(point: Point, display: DisplayGeometry): Point {
  return { x: point.x + display.boundsPhysical.x, y: point.y + display.boundsPhysical.y };
}

/** Windows/Electron 的全局 DIP 与物理全局并非总可只靠单个 scale 线性互换。 */
export function physicalGlobalToDipGlobal(point: Point, display: DisplayGeometry): Point {
  const local = physicalGlobalToDisplay(point, display);
  return {
    x: display.boundsDip.x + local.x / display.scaleFactor,
    y: display.boundsDip.y + local.y / display.scaleFactor,
  };
}

export function dipGlobalToPhysicalGlobal(point: Point, display: DisplayGeometry): Point {
  return {
    x: display.boundsPhysical.x + (point.x - display.boundsDip.x) * display.scaleFactor,
    y: display.boundsPhysical.y + (point.y - display.boundsDip.y) * display.scaleFactor,
  };
}

export function imageToPhysicalDisplay(point: Point, mapping: ImageMapping): Point {
  if (!(mapping.imageScale > 0) || !Number.isFinite(mapping.imageScale)) {
    throw new DisplayGeometryError('INVALID_IMAGE_MAPPING');
  }
  return {
    x: mapping.sourceRect.x + point.x / mapping.imageScale,
    y: mapping.sourceRect.y + point.y / mapping.imageScale,
  };
}

export function physicalDisplayToImage(point: Point, mapping: ImageMapping): Point {
  if (!(mapping.imageScale > 0) || !Number.isFinite(mapping.imageScale)) {
    throw new DisplayGeometryError('INVALID_IMAGE_MAPPING');
  }
  return {
    x: (point.x - mapping.sourceRect.x) * mapping.imageScale,
    y: (point.y - mapping.sourceRect.y) * mapping.imageScale,
  };
}

export function convertPoint(
  point: Point,
  from: SpatialPoint['space'],
  to: SpatialPoint['space'],
  display: DisplayGeometry,
  image?: ImageMapping,
): Point {
  if (![point.x, point.y].every(Number.isFinite)) throw new DisplayGeometryError('OUTSIDE_DISPLAY');
  assertGeometry(display, image?.geometryVersion);
  let physicalDisplay: Point;
  if (from === 'physicalGlobal') physicalDisplay = physicalGlobalToDisplay(point, display);
  else if (from === 'physicalInDisplay') physicalDisplay = point;
  else if (from === 'dipGlobal') {
    physicalDisplay = {
      x: (point.x - display.boundsDip.x) * display.scaleFactor,
      y: (point.y - display.boundsDip.y) * display.scaleFactor,
    };
  } else {
    if (!image) throw new DisplayGeometryError('INVALID_IMAGE_MAPPING');
    physicalDisplay = imageToPhysicalDisplay(point, image);
  }

  if (to === 'physicalInDisplay') return physicalDisplay;
  if (to === 'physicalGlobal') return physicalDisplayToGlobal(physicalDisplay, display);
  if (to === 'dipGlobal') return physicalGlobalToDipGlobal(physicalDisplayToGlobal(physicalDisplay, display), display);
  if (!image) throw new DisplayGeometryError('INVALID_IMAGE_MAPPING');
  return physicalDisplayToImage(physicalDisplay, image);
}

export function convertRect(
  rect: Rect,
  from: SpatialPoint['space'],
  to: SpatialPoint['space'],
  display: DisplayGeometry,
  image?: ImageMapping,
): Rect {
  const origin = convertPoint(rect, from, to, display, image);
  const corner = convertPoint({ x: rect.x + rect.width, y: rect.y + rect.height }, from, to, display, image);
  return {
    x: Math.min(origin.x, corner.x),
    y: Math.min(origin.y, corner.y),
    width: Math.abs(corner.x - origin.x),
    height: Math.abs(corner.y - origin.y),
  };
}

export function makeSpatialPoint(
  point: Point,
  space: SpatialPoint['space'],
  display: DisplayGeometry,
  observedAt: number,
  imageMetadata?: ImageCoordinateMetadata,
): SpatialPoint {
  if (space === 'image' && !imageMetadata) throw new DisplayGeometryError('INVALID_IMAGE_MAPPING');
  return {
    ...point,
    ...(imageMetadata ?? {}),
    space,
    displayId: display.displayId,
    scaleFactor: display.scaleFactor,
    geometryVersion: display.geometryVersion,
    observedAt,
  } as SpatialPoint;
}

export function makeSpatialRect(
  rect: Rect,
  space: SpatialRect['space'],
  display: DisplayGeometry,
  observedAt: number,
  imageMetadata?: ImageCoordinateMetadata,
): SpatialRect {
  if (space === 'image' && !imageMetadata) throw new DisplayGeometryError('INVALID_IMAGE_MAPPING');
  return {
    ...rect,
    ...(imageMetadata ?? {}),
    space,
    displayId: display.displayId,
    scaleFactor: display.scaleFactor,
    geometryVersion: display.geometryVersion,
    observedAt,
  } as SpatialRect;
}
