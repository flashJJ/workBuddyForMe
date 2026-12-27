/**
 * 真机修复：桌宠「伪造窗口」几何（真实 Electron 窗口内的可见窗口区域）。
 *
 * 真实窗口为容纳菲比尾巴/头发比可见角色大；背景画框、木框、剧本按钮、动效菜单等
 * 收进真实窗口内约一半大小、贴合 VRM 可见区域的内框，避免按钮被拉到远角、
 * 迷你尺寸时出现巨大空框。漫游边缘回弹也复用同一份可见内容框（归一化上报主进程）。
 */
import type { AvatarScreenRect } from '@/features/avatar';

export interface PetStageRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** 伪窗口相对真实窗口的最小宽高占比（迷你尺寸时也保持约半个窗口的可见画框） */
export const PET_PSEUDO_MIN_RATIO = 0.52;
/** 伪窗口最大宽/高占比：始终小于真实窗口，保证边框不铺满整窗、尾巴可越出画框 */
export const PET_PSEUDO_MAX_WIDTH_RATIO = 0.72;
export const PET_PSEUDO_MAX_HEIGHT_RATIO = 0.94;
export const PET_PSEUDO_EDGE_MARGIN = 6;

const clamp = (value: number, min: number, max: number): number =>
  min > max ? min : Math.min(Math.max(value, min), max);

const finiteRect = (rect: AvatarScreenRect | null | undefined): rect is AvatarScreenRect =>
  Boolean(
    rect &&
      [rect.x, rect.y, rect.width, rect.height].every((v) => typeof v === 'number' && Number.isFinite(v)) &&
      rect.width > 0 &&
      rect.height > 0,
  );

/** 由真实窗口视口 + VRM 可见包围盒推导内框（画框/按钮/气泡锚点） */
export function resolvePetPseudoWindow(
  viewport: { width: number; height: number },
  modelRect: AvatarScreenRect | null | undefined,
): PetStageRect {
  const vw = Math.max(0, Math.round(viewport.width));
  const vh = Math.max(0, Math.round(viewport.height));
  if (vw <= 0 || vh <= 0) return { x: 0, y: 0, width: 0, height: 0 };
  const edge = PET_PSEUDO_EDGE_MARGIN;
  const usableW = Math.max(1, vw - edge * 2);
  const usableH = Math.max(1, vh - edge * 2);
  const maxW = Math.max(1, Math.min(usableW, Math.round(vw * PET_PSEUDO_MAX_WIDTH_RATIO)));
  const maxH = Math.max(1, Math.min(usableH, Math.round(vh * PET_PSEUDO_MAX_HEIGHT_RATIO)));
  const minW = Math.min(maxW, Math.round(vw * PET_PSEUDO_MIN_RATIO));
  const minH = Math.min(maxH, Math.round(vh * PET_PSEUDO_MIN_RATIO));

  if (!finiteRect(modelRect)) {
    const width = clamp(Math.round(vw * 0.58), minW, maxW);
    const height = clamp(Math.round(vh * 0.58), minH, maxH);
    return {
      x: Math.round((vw - width) / 2),
      y: Math.max(edge, vh - height - edge),
      width,
      height,
    };
  }

  const left = clamp(modelRect.x, 0, vw);
  const right = clamp(modelRect.x + modelRect.width, 0, vw);
  const top = clamp(modelRect.y, 0, vh);
  const bottom = clamp(modelRect.y + modelRect.height, 0, vh);
  const mw = Math.max(0, right - left);
  const mh = Math.max(0, bottom - top);
  const padX = Math.max(18, mw * 0.18);
  const padTop = Math.max(16, mh * 0.05);
  const padBottom = 16;
  const width = clamp(Math.round(mw + padX * 2), minW, maxW);
  const height = clamp(Math.round(mh + padTop + padBottom), minH, maxH);
  // 真机修复：VRM 取景恒以视口中心对齐；伪窗口也以视口中心对齐，避免相框相对角色偏一边
  const centerX = vw / 2;
  const x = clamp(Math.round(centerX - width / 2), edge, Math.max(edge, vw - width - edge));
  const bottomEdge = clamp(Math.round(bottom + padBottom), edge, Math.max(edge, vh - edge));
  const y = clamp(bottomEdge - height, edge, Math.max(edge, vh - height - edge));
  return { x, y, width, height };
}

/** 归一化矩形（0..1）；非法返回 null */
export function normalizePetContentRect(
  modelRect: AvatarScreenRect | null | undefined,
  viewport: { width: number; height: number },
): { x: number; y: number; width: number; height: number } | null {
  if (!finiteRect(modelRect)) return null;
  const vw = viewport.width;
  const vh = viewport.height;
  if (!(vw > 0) || !(vh > 0)) return null;
  const left = clamp(modelRect.x, 0, vw);
  const right = clamp(modelRect.x + modelRect.width, 0, vw);
  const top = clamp(modelRect.y, 0, vh);
  const bottom = clamp(modelRect.y + modelRect.height, 0, vh);
  const width = right - left;
  const height = bottom - top;
  if (!(width > 1) || !(height > 1)) return null;
  return { x: left / vw, y: top / vh, width: width / vw, height: height / vh };
}

/**
 * 真机修复：漫游边缘回弹以「伪窗口（可见画框）」为边，而不是可见 VRM 包围盒。
 * 否则回弹停住后画框/假窗口与屏幕边之间还会剩下一圈空隙。
 */
export function normalizePetPseudoWindow(
  viewport: { width: number; height: number },
  modelRect: AvatarScreenRect | null | undefined,
): { x: number; y: number; width: number; height: number } | null {
  const pseudo = resolvePetPseudoWindow(viewport, modelRect);
  if (!(pseudo.width > 0) || !(pseudo.height > 0)) return null;
  return normalizePetContentRect(pseudo, viewport);
}

/** 浮层（气泡/征询卡/剧本面板/动效菜单）统一缩放基准：lg 伪窗口宽约 420px */
export const PET_OVERLAY_BASE_WIDTH = 420;
export const PET_OVERLAY_MIN_SCALE = 0.62;
export const PET_OVERLAY_MAX_SCALE = 1.1;

/** 由伪窗口尺寸求浮层缩放（小档位锁定 0.62 保底可读；无尺寸回落 1） */
export function resolvePetOverlayScale(
  rect: Pick<PetStageRect, 'width' | 'height'> | null | undefined,
): number {
  const width = rect?.width ?? 0;
  if (!(width > 0)) return 1;
  return clamp(width / PET_OVERLAY_BASE_WIDTH, PET_OVERLAY_MIN_SCALE, PET_OVERLAY_MAX_SCALE);
}

/** 浮层文字/间距像素随伪窗口缩放并保底，避免小档位固定 px 撑破假窗口 */
export function petOverlayPx(
  basePx: number,
  rect: Pick<PetStageRect, 'width' | 'height'> | null | undefined,
  minPx = 1,
): number {
  return Math.max(minPx, Math.round(basePx * resolvePetOverlayScale(rect) * 10) / 10);
}
