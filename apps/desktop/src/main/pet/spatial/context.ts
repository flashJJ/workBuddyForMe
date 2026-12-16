import type { DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import { petSpatialContextSchema, type PetSpatialContext } from '@wbfm/shared/pet';

export interface PetSpatialWindow {
  isDestroyed?(): boolean;
  getBounds(): { x: number; y: number; width: number; height: number };
}

/** 只读组装；无法唯一确定当前 display/geometry 时返回 null，不套主屏参数。 */
export function readPetSpatialContext(input: {
  win: PetSpatialWindow | null;
  windowGeneration: number;
  geometry?: DisplayGeometrySnapshot;
  displayId?: string | null;
  now?: number;
}): PetSpatialContext | null {
  const win = input.win;
  if (!win || win.isDestroyed?.()) return null;
  const bounds = win.getBounds();
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(Number.isFinite) ||
      bounds.width <= 0 || bounds.height <= 0) return null;
  const display = input.geometry?.displays.find((item) => item.displayId === input.displayId);
  if (!input.geometry || !display || display.geometryVersion !== input.geometry.geometryVersion) {
    return null;
  }
  const parsed = petSpatialContextSchema.safeParse({
    windowGeneration: input.windowGeneration, ...bounds,
    displayId: display.displayId, geometryVersion: display.geometryVersion,
    scaleFactor: display.scaleFactor, observedAt: input.now ?? Date.now(),
  });
  return parsed.success ? parsed.data : null;
}
