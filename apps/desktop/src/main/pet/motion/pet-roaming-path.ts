/**
 * v7.8 Task 4：底部安全通道路径与漫步契约（纯函数/类型，供控制器与测试复用）。
 */
import { PET_EDGE_MARGIN, type Rect } from '../pet-state';
import type { PetContentInsets } from './bounds/pet-content-insets';

export const ROAM_TICK_MS = 34;
export const ROAM_DEFAULT_DWELL_MS = 1200;
/** Task 1/3 标定：0.30 world/s ÷ 0.00393304 world/DIP ≈ 76.28 DIP/s */
export const ROAM_DEFAULT_SPEED_DIP_PER_S = 76.28;
/** 产品漫步窗速：与步频 0.9Hz 配套提速（按实际计时/取整换算目标约 136–140，实测窗速约 104dip/s），approach 仍用默认标定窗速。 */
export const ROAMING_PRODUCT_SPEED_DIP_PER_S = 140;
export const ROAM_DEFAULT_SPAN_DIP = 96;
/** 产品漫步单程距离：96dip 只够半步，拉长到约 360dip（日常步态 0.9Hz 下约 3 个完整步态周期/6 步）便于观察与连续行走。 */
export const ROAMING_PRODUCT_SPAN_DIP = 360;
/** 产品漫步端点歇脚时长与单次出门的折返上限：走两段后回原位休息，不再无限来回。 */
export const ROAMING_PRODUCT_DWELL_MS = 2400;
export const ROAMING_PRODUCT_MAX_TURNS = 2;

export interface RoamPoint { x: number; y: number }
export type RoamState = 'idle' | 'moving' | 'dwelling' | 'paused' | 'returning' | 'stopped';

export interface RoamTurnEvent {
  type: 'turn';
  movementId: string;
  direction: 1 | -1;
  endpoint: 'start' | 'end';
  at: RoamPoint;
  atMs: number;
}
export interface RoamStepEvent {
  type: 'step';
  movementId: string;
  position: RoamPoint;
  direction: 1 | -1;
  state: RoamState;
  atMs: number;
}
export interface RoamStartOptions {
  movementId?: string;
  speedDip?: number;
  /** 自动生成底部往返路径时的左右跨度（dip）；不传用 deps/默认 96。 */
  spanDip?: number;
  pathDip?: RoamPoint[];
  /** 跨屏漫步：允许路径/窗口跨多显示器，跳过单屏工作区夹紧与 display-changed 检查 */
  crossDisplay?: boolean;
  allowedDisplayId?: string | null;
  dwellMs?: number;
  /** v7.9 Task 5：单程到达终点后停止并上报 arrived，不折返停留。 */
  oneWay?: boolean;
  /** 到达端点后允许转向的次数上限；达到后自动返航 home 并结束（不传=无限往返）。 */
  maxTurns?: number;
}
export interface RoamMotionRequestInput {
  movementId?: string;
  pathDip: RoamPoint[];
  speedDip: number;
  crossDisplay?: boolean;
  allowedDisplayId?: string | null;
  /** 可见内容框内缩（DIP）；移动仲裁层据此按可见身体夹紧工作区 */
  contentInsets?: PetContentInsets;
}
export interface PetRoamWindow {
  isDestroyed(): boolean;
  getBounds(): Rect;
  setBounds?(bounds: Rect): void;
  setPosition?(x: number, y: number): void;
}
/** 真机修复：转身动画时长（与渲染层 ROAMING_TURN_MS 一致）；转完身前不移动窗口 */
export const ROAM_TURN_DELAY_MS = 700;

export interface PetRoamingDeps {
  getFixedSize: () => { width: number; height: number };
  /** 可见 VRM 内容框相对窗口的内缩（DIP）；缺省按整窗（旧行为） */
  getContentInsets?: () => PetContentInsets | null;
  /** 起步/折返转身等待时长（ms）；缺省 0（单测旧行为）；生产传 ROAM_TURN_DELAY_MS */
  turnDelayMs?: number;
  getWorkArea: (bounds: Rect) => Rect | null;
  getDisplayId?: (bounds: Rect) => string | null;
  beginMotion?: (win: PetRoamWindow, request: RoamMotionRequestInput) => string | null;
  endMotion?: (movementId: string, reason: string) => void;
  writeBounds?: (win: PetRoamWindow, movementId: string, bounds: Rect) => boolean;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  now?: () => number;
  tickMs?: number;
  dwellMs?: number;
  speedDip?: number;
  spanDip?: number;
  onTurn?: (event: RoamTurnEvent) => void;
  onStep?: (event: RoamStepEvent) => void;
  onReturned?: () => void;
  onStateChange?: (snapshot: RoamSnapshot) => void;
  log?: (message: string) => void;
}
export interface RoamSnapshot {
  state: RoamState;
  movementId: string | null;
  position: RoamPoint;
  home: RoamPoint;
  path: RoamPoint[];
  targetIndex: number;
  direction: 1 | -1;
  turns: number;
  stopReason: string | null;
  pausedReason: string | null;
  distanceMovedDip: number;
  writeCount: number;
  speedDip: number;
}

export const finiteNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
export const clampValue = (v: number, min: number, max: number): number =>
  min > max ? min : Math.min(Math.max(v, min), max);

export function clampRoamPoint(point: RoamPoint, size: { width: number; height: number }, area: Rect): RoamPoint {
  const minX = area.x + PET_EDGE_MARGIN;
  const maxX = area.x + area.width - size.width - PET_EDGE_MARGIN;
  const minY = area.y + PET_EDGE_MARGIN;
  const maxY = area.y + area.height - size.height - PET_EDGE_MARGIN;
  return {
    x: Math.round(clampValue(point.x, minX, maxX)),
    y: Math.round(clampValue(point.y, minY, maxY)),
  };
}

/** 默认路径：当前窗所在显示器 workArea 底部安全通道的左右端点。空间不足返回 null。 */
export function buildBottomRoamPath(
  bounds: Rect,
  size: { width: number; height: number },
  area: Rect,
  spanDip = ROAM_DEFAULT_SPAN_DIP,
): RoamPoint[] | null {
  const minX = area.x + PET_EDGE_MARGIN;
  const maxX = area.x + area.width - size.width - PET_EDGE_MARGIN;
  const baseY = area.y + area.height - size.height - PET_EDGE_MARGIN;
  const laneY = Math.round(clampValue(baseY, area.y + PET_EDGE_MARGIN, area.y + area.height - size.height - PET_EDGE_MARGIN));
  const currentX = clampValue(bounds.x, minX, maxX);
  let left = clampValue(currentX - spanDip / 2, minX, maxX);
  let right = clampValue(currentX + spanDip / 2, minX, maxX);
  // 起点贴近工作区边缘时向可用一侧补足跨度，避免请求 360dip 只走半程就折返。
  if (finiteNumber(spanDip) && spanDip > 0 && maxX > minX && right - left < spanDip) {
    const target = Math.min(spanDip, maxX - minX);
    if (left <= minX) right = Math.min(maxX, left + target);
    else if (right >= maxX) left = Math.max(minX, right - target);
  }
  if (right - left < 1) { left = minX; right = maxX; }
  if (right - left < 1) return null;
  return [{ x: Math.round(left), y: laneY }, { x: Math.round(right), y: laneY }];
}

/** 解析本次 roam 的路径：显式 pathDip（可 crossDisplay）或按 spanDip 生成单屏底部路径。 */
export function resolveRoamPath(
  bounds: Rect, size: { width: number; height: number }, area: Rect, options: RoamStartOptions,
): { path: RoamPoint[]; crossDisplay: boolean } | null {
  let path: RoamPoint[] | null = null;
  let crossDisplay = false;
  if (options.pathDip && options.pathDip.length >= 2 &&
      options.pathDip.every((p) => p && finiteNumber(p.x) && finiteNumber(p.y))) {
    crossDisplay = options.crossDisplay === true;
    path = crossDisplay
      ? options.pathDip.map((p) => ({ x: Math.round(p.x), y: Math.round(p.y) }))
      : options.pathDip.map((p) => clampRoamPoint(p, size, area));
    if (path.every((p) => p.x === path![0]!.x && p.y === path![0]!.y)) path = null;
  } else {
    const requestedSpan = options.spanDip ?? ROAM_DEFAULT_SPAN_DIP;
    const spanDip = finiteNumber(requestedSpan) && requestedSpan > 0 ? requestedSpan : ROAM_DEFAULT_SPAN_DIP;
    path = buildBottomRoamPath(bounds, size, area, spanDip);
  }
  return path && path.length >= 2 ? { path, crossDisplay } : null;
}

/** 跨屏多段路径初始目标：从离 home 最近的路径点出发，朝相邻点走，折返后覆盖全程。 */
export function initialCrossDisplayTarget(
  path: readonly RoamPoint[], home: RoamPoint,
): { targetIndex: number; direction: 1 | -1 } {
  let nearest = 0; let best = Infinity;
  for (let i = 0; i < path.length; i += 1) {
    const d = Math.hypot(path[i]!.x - home.x, path[i]!.y - home.y);
    if (d < best) { best = d; nearest = i; }
  }
  const targetIndex = nearest === 0 ? 1 : nearest >= path.length - 1 ? path.length - 2 : nearest + 1;
  return { targetIndex, direction: targetIndex > nearest ? 1 : -1 };
}

export interface DisplayWorkAreaGeometry {
  scaleFactor: number;
  boundsPhysical: Rect;
  workAreaPhysical: Rect;
  boundsDip: Rect;
}

/** 把各显示器 workAreaPhysical 按 scaleFactor 换算成全局 DIP 工作区。 */
export function displayWorkAreasDip(
  displays: readonly DisplayWorkAreaGeometry[] | null | undefined,
): Rect[] {
  const out: Rect[] = [];
  for (const d of displays ?? []) {
    const s = d?.scaleFactor;
    if (!finiteNumber(s) || s <= 0) continue;
    const rect = {
      x: d.boundsDip.x + (d.workAreaPhysical.x - d.boundsPhysical.x) / s,
      y: d.boundsDip.y + (d.workAreaPhysical.y - d.boundsPhysical.y) / s,
      width: d.workAreaPhysical.width / s,
      height: d.workAreaPhysical.height / s,
    };
    if (finiteNumber(rect.x) && finiteNumber(rect.y) && rect.width > 0 && rect.height > 0) out.push(rect);
  }
  return out;
}

/**
 * 跨屏底部安全通道：在窗口当前底行（同一水平带）合并相邻显示器工作区，
 * 返回横跨所有可通行显示器的路径端点；单屏/不相邻时回落 null 由单屏路径处理。
 */
export function buildCrossDisplayRoamPath(
  bounds: Rect,
  size: { width: number; height: number },
  areas: readonly Rect[],
): RoamPoint[] | null {
  const usable = areas
    .filter((a) => a.width >= size.width + 2 * PET_EDGE_MARGIN && a.height >= size.height + 2 * PET_EDGE_MARGIN)
    .slice()
    .sort((a, b) => a.x - b.x);
  if (usable.length < 2) return null;
  const cx = bounds.x + size.width / 2;
  const cy = bounds.y + size.height / 2;
  const curIdx = Math.max(0, usable.findIndex(
    (a) => cx >= a.x && cx <= a.x + a.width && cy >= a.y && cy <= a.y + a.height,
  ));
  // 只合并与当前屏水平连续的显示器（相邻边界误差 ≤2dip）
  let first = curIdx; let last = curIdx;
  while (first > 0 && usable[first]!.x - (usable[first - 1]!.x + usable[first - 1]!.width) <= 2) first -= 1;
  while (last < usable.length - 1 && usable[last + 1]!.x - (usable[last]!.x + usable[last]!.width) <= 2) last += 1;
  const group = usable.slice(first, last + 1);
  if (group.length < 2) return null;
  const points: RoamPoint[] = [];
  const push = (x: number, y: number) => {
    const p = { x: Math.round(x), y: Math.round(y) };
    const prev = points[points.length - 1];
    if (!prev || prev.x !== p.x || prev.y !== p.y) points.push(p);
  };
  for (const a of group) {
    const leftX = a.x + PET_EDGE_MARGIN;
    const rightX = a.x + a.width - size.width - PET_EDGE_MARGIN;
    const laneY = a.y + a.height - size.height - PET_EDGE_MARGIN;
    push(leftX, laneY); push(rightX, laneY);
  }
  return points.length >= 2 ? points : null;
}

export function sameRoamRect(a: Rect, b: Rect): boolean {
  return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}
