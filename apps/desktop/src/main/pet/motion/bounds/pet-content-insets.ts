/**
 * 真机修复：可见 VRM 内容框相对真实窗口的内缩（DIP）。
 *
 * 透明大窗为了容纳菲比尾巴/头发比可见角色大很多；漫游边缘回弹/夹紧应让
 * 可见内容框贴着工作区边缘，而不是让透明窗外沿先碰到屏幕边缘。
 */
import type { Rect } from '../../pet-state';

export interface PetContentInsets {
  left: number;
  top: number;
  right: number;
  bottom: number;
}

export const ZERO_CONTENT_INSETS: PetContentInsets = { left: 0, top: 0, right: 0, bottom: 0 };

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export function hasContentInsets(insets: PetContentInsets | null | undefined): boolean {
  return Boolean(insets && (insets.left > 0 || insets.top > 0 || insets.right > 0 || insets.bottom > 0));
}

/** 清洗并夹紧内缩：非法字段归零；保证内容宽高至少 1 DIP，跨轴超界按比例缩放并取整 */
export function sanitizeContentInsets(
  raw: PetContentInsets | null | undefined,
  size: { width: number; height: number },
): PetContentInsets {
  if (!raw || !(size.width > 0) || !(size.height > 0)) return ZERO_CONTENT_INSETS;
  let left = finite(raw.left) && raw.left > 0 ? raw.left : 0;
  let right = finite(raw.right) && raw.right > 0 ? raw.right : 0;
  let top = finite(raw.top) && raw.top > 0 ? raw.top : 0;
  let bottom = finite(raw.bottom) && raw.bottom > 0 ? raw.bottom : 0;
  const maxX = Math.max(0, size.width - 1);
  const maxY = Math.max(0, size.height - 1);
  if (left + right > maxX) {
    const k = left + right > 0 ? maxX / (left + right) : 0;
    left *= k;
    right *= k;
  }
  if (top + bottom > maxY) {
    const k = top + bottom > 0 ? maxY / (top + bottom) : 0;
    top *= k;
    bottom *= k;
  }
  return {
    left: Math.max(0, Math.round(left)),
    top: Math.max(0, Math.round(top)),
    right: Math.max(0, Math.round(right)),
    bottom: Math.max(0, Math.round(bottom)),
  };
}

export function contentSizeOf(
  size: { width: number; height: number },
  insets: PetContentInsets,
): { width: number; height: number } {
  return {
    width: Math.max(1, size.width - insets.left - insets.right),
    height: Math.max(1, size.height - insets.top - insets.bottom),
  };
}

/** 窗口坐标 → 内容框坐标（左上角） */
export function contentPointOf(
  point: { x: number; y: number },
  insets: PetContentInsets,
): { x: number; y: number } {
  return { x: point.x + insets.left, y: point.y + insets.top };
}

/** 内容框坐标 → 窗口坐标（左上角） */
export function windowPointOf(
  point: { x: number; y: number },
  insets: PetContentInsets,
): { x: number; y: number } {
  return { x: point.x - insets.left, y: point.y - insets.top };
}

export function contentBoundsOf(bounds: Rect, insets: PetContentInsets): Rect {
  const content = contentSizeOf(bounds, insets);
  return { x: bounds.x + insets.left, y: bounds.y + insets.top, ...content };
}
