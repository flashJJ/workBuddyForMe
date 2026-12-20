/**
 * v7.9 Task 6：目标矩形 → 桌宠渲染层（pet 窗口）内 CSS 坐标的安全裁剪投影。
 * 仅覆盖 pet 窗口可见区域；完整桌面目标框需 desktop overlay，不在本切片范围。
 * 任何几何不匹配/非法输入 fail-closed 返回 null，不伪造坐标。
 */
import type { SpatialTarget } from '@wbfm/shared/schemas';
import type { PetSpatialContext } from '@wbfm/shared/pet';

export interface IndicatorRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export type IndicatorEdge = 'left' | 'right' | 'top' | 'bottom' | 'center';

export interface IndicatorGeometry {
  frame: IndicatorRect | null;
  leader: { x1: number; y1: number; x2: number; y2: number } | null;
  marker: { x: number; y: number; side: IndicatorEdge } | null;
  clipped: boolean;
}

export interface IndicatorPromptPlacement {
  x: number;
  y: number;
  width: number;
  height: number;
  slot: 'top' | 'bottom' | 'center';
  overlapsTarget: boolean;
}

export interface IndicatorLabelPlacement {
  top: number;
  align: 'left' | 'center' | 'right';
}

const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);
const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));

function validContext(context: PetSpatialContext | null | undefined): context is PetSpatialContext {
  return Boolean(
    context &&
    finite(context.x) && finite(context.y) &&
    finite(context.width) && context.width > 0 &&
    finite(context.height) && context.height > 0 &&
    typeof context.displayId === 'string' && context.displayId.trim().length > 0 &&
    Number.isInteger(context.geometryVersion) && context.geometryVersion >= 0 &&
    finite(context.scaleFactor) && context.scaleFactor > 0,
  );
}

function edgeMarker(
  cx: number,
  cy: number,
  width: number,
  height: number,
  inset: number,
): { x: number; y: number; side: IndicatorEdge } {
  const overLeft = inset - cx;
  const overRight = cx - (width - inset);
  const overTop = inset - cy;
  const overBottom = cy - (height - inset);
  let side: IndicatorEdge = 'center';
  let maxOverflow = 0;
  if (overLeft > maxOverflow) { maxOverflow = overLeft; side = 'left'; }
  if (overRight > maxOverflow) { maxOverflow = overRight; side = 'right'; }
  if (overTop > maxOverflow) { maxOverflow = overTop; side = 'top'; }
  if (overBottom > maxOverflow) { maxOverflow = overBottom; side = 'bottom'; }
  const x = side === 'left' ? inset : side === 'right' ? width - inset : clamp(cx, inset, width - inset);
  const y = side === 'top' ? inset : side === 'bottom' ? height - inset : clamp(cy, inset, height - inset);
  return { x, y, side };
}

/**
 * 目标 dipGlobal 矩形 → pet 窗口本地 CSS 坐标的裁剪框/引线/边缘标记。
 * - 与 petSpatialContext 的 displayId/geometryVersion/scaleFactor 不一致即返回 null；
 * - 目标部分在窗口内时返回裁剪框；完全在窗口外时仅返回边缘标记与引线（不生成假框）。
 */
export function projectIndicatorGeometry(input: {
  rect: NonNullable<SpatialTarget['targetRect']> | null | undefined;
  viewport: { width: number; height: number };
  context: PetSpatialContext | null | undefined;
}): IndicatorGeometry | null {
  if (!input || typeof input !== 'object') return null;
  const { rect, viewport, context } = input;
  if (!validContext(context)) return null;
  if (!rect || rect.space !== 'dipGlobal') return null;
  if (!finite(rect.x) || !finite(rect.y) || !finite(rect.width) || !finite(rect.height)) return null;
  if (!(rect.width > 0) || !(rect.height > 0)) return null;
  if (rect.displayId !== context.displayId) return null;
  if (rect.geometryVersion !== context.geometryVersion) return null;
  if (rect.scaleFactor !== context.scaleFactor) return null;
  if (!viewport || !finite(viewport.width) || !finite(viewport.height)) return null;
  if (!(viewport.width > 0) || !(viewport.height > 0)) return null;

  const vw = viewport.width;
  const vh = viewport.height;
  const scaleX = vw / context.width;
  const scaleY = vh / context.height;
  const rawX = (rect.x - context.x) * scaleX;
  const rawY = (rect.y - context.y) * scaleY;
  const rawW = rect.width * scaleX;
  const rawH = rect.height * scaleY;
  if (![rawX, rawY, rawW, rawH].every(Number.isFinite)) return null;

  const left = Math.max(0, rawX);
  const top = Math.max(0, rawY);
  const right = Math.min(vw, rawX + rawW);
  const bottom = Math.min(vh, rawY + rawH);
  const hasIntersection = right > left && bottom > top;
  const frame: IndicatorRect | null = hasIntersection
    ? { x: left, y: top, width: right - left, height: bottom - top }
    : null;
  const clipped = rawX < 0 || rawY < 0 || rawX + rawW > vw || rawY + rawH > vh;

  const cx = rawX + rawW / 2;
  const cy = rawY + rawH / 2;
  const inset = Math.min(8, vw / 4, vh / 4);
  const centerInside = cx >= 0 && cx <= vw && cy >= 0 && cy <= vh;
  const marker = centerInside
    ? { x: clamp(cx, 0, vw), y: clamp(cy, 0, vh), side: 'center' as const }
    : edgeMarker(cx, cy, vw, vh, inset);

  const anchor = { x: vw / 2, y: vh * 0.55 };
  const leader = Math.hypot(marker.x - anchor.x, marker.y - anchor.y) > 2
    ? { x1: anchor.x, y1: anchor.y, x2: marker.x, y2: marker.y }
    : null;

  return { frame, leader, marker, clipped };
}

/**
 * 高亮层标签在 pet 窗口内的安全落位（避免旧实现用 -translate-x-1/2 在左右缘被裁剪或被 overflow-hidden 切掉）：
 * - 横向按标记位于左/中/右三分之一选择左对齐/居中/右对齐（容器两边保留 margin，不越界）；
 * - 纵向优先放在标记下方，靠近底部时自动上移使整块标签（含可选已确认恢复提示）留在窗口内；
 * - 无几何锚点时居中放在窗口 30% 高度。
 */
export function resolveIndicatorLabelPlacement(input: {
  anchor?: { x: number; y: number } | null;
  viewport: { width: number; height: number };
  rows?: number;
  margin?: number;
}): IndicatorLabelPlacement | null {
  if (!input || typeof input !== 'object') return null;
  const { viewport } = input;
  if (!viewport || !finite(viewport.width) || !finite(viewport.height)) return null;
  if (!(viewport.width > 0) || !(viewport.height > 0)) return null;
  const margin = finite(input.margin) && input.margin >= 0 ? input.margin : 8;
  const rows = input.rows === 2 ? 2 : 1;
  const rowHeight = 20;
  const rowGap = 2;
  const blockHeight = rows * rowHeight + (rows - 1) * rowGap;
  const maxTop = Math.max(margin, viewport.height - margin - blockHeight);
  const anchorX = input.anchor && finite(input.anchor.x) ? input.anchor.x : null;
  const anchorY = input.anchor && finite(input.anchor.y) ? input.anchor.y : null;
  if (anchorX === null || anchorY === null) {
    return {
      top: Math.round(clamp(viewport.height * 0.3, margin, maxTop)),
      align: 'center',
    };
  }
  const belowTop = anchorY + 10;
  const preferredTop = belowTop + blockHeight <= viewport.height - margin
    ? belowTop
    : anchorY - 8 - blockHeight;
  const align: IndicatorLabelPlacement['align'] = anchorX < viewport.width / 3
    ? 'left'
    : anchorX > (viewport.width * 2) / 3 ? 'right' : 'center';
  return {
    top: Math.round(clamp(preferredTop, margin, maxTop)),
    align,
  };
}

function overlapArea(a: IndicatorRect, b: IndicatorRect): number {
  const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x);
  const height = Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y);
  return width > 0 && height > 0 ? width * height : 0;
}

/**
 * 确认提示在 pet 窗口内的安全落位：
 * 优先 bottom/top/center 中与可见目标框零重叠的槽位；全部重叠时取重叠面积最小者并标记 overlapsTarget。
 */
export function resolveIndicatorPromptPlacement(input: {
  viewport: { width: number; height: number };
  avoid?: IndicatorRect | null;
  candidateCount?: number;
  promptHeight?: number;
  margin?: number;
}): IndicatorPromptPlacement | null {
  if (!input || typeof input !== 'object') return null;
  const { viewport } = input;
  if (!viewport || !finite(viewport.width) || !finite(viewport.height)) return null;
  if (!(viewport.width > 0) || !(viewport.height > 0)) return null;
  const margin = finite(input.margin) && input.margin >= 0 ? input.margin : 8;
  const vw = viewport.width;
  const vh = viewport.height;
  const width = Math.max(0, Math.min(236, vw - margin * 2));
  const candidateCount = typeof input.candidateCount === 'number' && Number.isFinite(input.candidateCount)
    ? Math.max(0, Math.floor(input.candidateCount))
    : 0;
  // 候选列表按真实行高/间距/最大高度估算（max-h-40=160），并保留标题/提示/按钮/内边距安全余量；
  // 旧估算 76+n*34 在 2 候选（实际约 178.7px）时低估约 35px，导致 270×480 桌宠窗内底部按钮被裁出视口。
  const candidateListHeight = candidateCount > 0
    ? Math.min(160, candidateCount * 42 + (candidateCount - 1) * 4)
    : 0;
  const desiredHeight = finite(input.promptHeight)
    ? input.promptHeight
    : candidateCount > 0 ? 96 + candidateListHeight : 108;
  const height = Math.max(0, Math.min(desiredHeight, vh - margin * 2));
  const x = clamp((vw - width) / 2, margin, Math.max(margin, vw - width - margin));
  const slots: { slot: IndicatorPromptPlacement['slot']; y: number }[] = [
    { slot: 'bottom', y: Math.max(margin, vh - height - margin) },
    { slot: 'top', y: margin },
    { slot: 'center', y: Math.max(margin, (vh - height) / 2) },
  ];
  const avoid = input.avoid && finite(input.avoid.x) && finite(input.avoid.y) &&
    finite(input.avoid.width) && finite(input.avoid.height) && input.avoid.width > 0 && input.avoid.height > 0
    ? input.avoid
    : null;

  let best: IndicatorPromptPlacement | null = null;
  let bestOverlap = Number.POSITIVE_INFINITY;
  for (const slot of slots) {
    const placement: IndicatorPromptPlacement = {
      x,
      y: slot.y,
      width,
      height,
      slot: slot.slot,
      overlapsTarget: false,
    };
    const overlap = avoid ? overlapArea(placement, avoid) : 0;
    if (overlap <= 0) return { ...placement, overlapsTarget: false };
    if (overlap < bestOverlap) {
      bestOverlap = overlap;
      best = { ...placement, overlapsTarget: true };
    }
  }
  return best;
}
