/** v7.67 M2：采集遮罩纯几何与 BGRA 位图遮罩（不依赖 Electron，可在 node 下单测）。 */
import type { ObservationDisplayInfo, ObservationRect } from './contracts';

const finiteRect = (rect: ObservationRect | null | undefined): rect is ObservationRect => {
  if (!rect || typeof rect !== 'object') return false;
  return [rect.x, rect.y, rect.width, rect.height].every((value) =>
    typeof value === 'number' && Number.isFinite(value));
};

/**
 * 窗口/overlay 的全局 DIP 矩形 → 目标显示器物理像素局部矩形（夹紧到画面内）。
 * localX = (rect.x - display.boundsDip.x) * scaleFactor，避免跨显示器 DPI 原点漂移。
 */
export function displayLocalPhysicalRegions(
  display: Pick<ObservationDisplayInfo, 'boundsDip' | 'scaleFactor'>,
  rects: readonly ObservationRect[],
  targetWidth: number,
  targetHeight: number,
): ObservationRect[] {
  const scale = display.scaleFactor;
  if (!Number.isFinite(scale) || scale <= 0 ||
      !Number.isInteger(targetWidth) || !Number.isInteger(targetHeight) ||
      targetWidth <= 0 || targetHeight <= 0) {
    return [];
  }
  const regions: ObservationRect[] = [];
  for (const rect of rects) {
    if (!finiteRect(rect) || rect.width <= 0 || rect.height <= 0) continue;
    const localX = (rect.x - display.boundsDip.x) * scale;
    const localY = (rect.y - display.boundsDip.y) * scale;
    const localW = rect.width * scale;
    const localH = rect.height * scale;
    const x0 = Math.max(0, Math.floor(localX));
    const y0 = Math.max(0, Math.floor(localY));
    const x1 = Math.min(targetWidth, Math.ceil(localX + localW));
    const y1 = Math.min(targetHeight, Math.ceil(localY + localH));
    if (x1 <= x0 || y1 <= y0) continue;
    regions.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }
  return regions;
}

/**
 * 把 BGRA 位图内的遮罩区域涂成不透明黑（B=G=R=0, A=255）。
 * 直接修改传入的 Uint8Array；越界区域自动夹紧，返回覆盖像素数。
 */
export function maskBitmapRegions(
  bitmap: Uint8Array,
  width: number,
  height: number,
  regions: readonly ObservationRect[],
): number {
  if (!Number.isInteger(width) || !Number.isInteger(height) || width <= 0 || height <= 0) return 0;
  if (bitmap.length < width * height * 4) return 0;
  let masked = 0;
  for (const region of regions) {
    if (!finiteRect(region)) continue;
    const x0 = Math.max(0, Math.floor(region.x));
    const y0 = Math.max(0, Math.floor(region.y));
    const x1 = Math.min(width, Math.ceil(region.x + region.width));
    const y1 = Math.min(height, Math.ceil(region.y + region.height));
    if (x1 <= x0 || y1 <= y0) continue;
    for (let y = y0; y < y1; y += 1) {
      for (let x = x0; x < x1; x += 1) {
        const offset = (y * width + x) * 4;
        bitmap[offset] = 0;
        bitmap[offset + 1] = 0;
        bitmap[offset + 2] = 0;
        bitmap[offset + 3] = 255;
      }
    }
    masked += (x1 - x0) * (y1 - y0);
  }
  return masked;
}
