/**
 * v7.8 Task 4：底部安全通道路径与漫步契约（纯函数/类型，供控制器与测试复用）。
 */
import { PET_EDGE_MARGIN, type Rect } from '../pet-state';

export const ROAM_TICK_MS = 34;
export const ROAM_DEFAULT_DWELL_MS = 1200;
/** Task 1/3 标定：0.30 world/s ÷ 0.00393304 world/DIP ≈ 76.28 DIP/s */
export const ROAM_DEFAULT_SPEED_DIP_PER_S = 76.28;
/** 产品漫步窗速：与步频 0.9Hz 配套提速（按实际计时/取整换算目标约 136–140，实测窗速约 104dip/s），approach 仍用默认标定窗速。 */
export const ROAMING_PRODUCT_SPEED_DIP_PER_S = 140;
export const ROAM_DEFAULT_SPAN_DIP = 96;
/** 产品漫步单程距离：96dip 只够半步，拉长到约 360dip（日常步态 0.9Hz 下约 3 个完整步态周期/6 步）便于观察与连续行走。 */
export const ROAMING_PRODUCT_SPAN_DIP = 360;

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
  allowedDisplayId?: string | null;
  dwellMs?: number;
  /** v7.9 Task 5：单程到达终点后停止并上报 arrived，不折返停留。 */
  oneWay?: boolean;
}
export interface RoamMotionRequestInput {
  movementId?: string;
  pathDip: RoamPoint[];
  speedDip: number;
  allowedDisplayId?: string | null;
}
export interface PetRoamWindow {
  isDestroyed(): boolean;
  getBounds(): Rect;
  setBounds?(bounds: Rect): void;
  setPosition?(x: number, y: number): void;
}
export interface PetRoamingDeps {
  getFixedSize: () => { width: number; height: number };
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

export function sameRoamRect(a: Rect, b: Rect): boolean {
  return Math.abs(a.x - b.x) < 0.5 && Math.abs(a.y - b.y) < 0.5 &&
    Math.abs(a.width - b.width) < 0.5 && Math.abs(a.height - b.height) < 0.5;
}
