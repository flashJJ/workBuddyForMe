/**
 * v7.22：漫步启动规划、窗口守卫与单步推进纯函数（从 pet-roaming.ts 抽出）。
 * 控制器只保留生命周期/定时器/窗口写入，校验与位置计算集中在此。
 */
import type { Rect } from '../pet-state';
import {
  clampRoamPoint, clampValue, finiteNumber, initialCrossDisplayTarget, resolveRoamPath,
  sameRoamRect, ROAM_DEFAULT_SPEED_DIP_PER_S,
  type PetRoamingDeps, type PetRoamWindow, type RoamMotionRequestInput, type RoamPoint,
  type RoamStartOptions,
} from './pet-roaming-path';

export interface RoamStartPlan {
  area: Rect;
  path: RoamPoint[];
  crossDisplay: boolean;
  home: RoamPoint;
  speed: number;
  requestedDisplay: string | null;
  request: RoamMotionRequestInput;
  targetIndex: number;
  direction: 1 | -1;
  maxTurns: number;
}

/** 启动前校验与路径规划；任一校验失败返回 null（校验顺序与原控制器保持一致）。 */
export function planRoamStart(
  bounds: Rect,
  readSize: () => { width: number; height: number } | null | undefined,
  readArea: (bounds: Rect) => Rect | null,
  options: RoamStartOptions,
  deps: Pick<PetRoamingDeps, 'speedDip' | 'spanDip' | 'getDisplayId'>,
): RoamStartPlan | null {
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(finiteNumber)) return null;
  const size = readSize();
  if (!size || !(size.width > 0 && size.height > 0)) return null;
  const area = readArea(bounds);
  if (!area) return null;
  const readDisplay = deps.getDisplayId;
  const requestedDisplay = options.allowedDisplayId !== undefined
    ? options.allowedDisplayId : readDisplay?.(bounds) ?? null;
  if (requestedDisplay && readDisplay) {
    const current = readDisplay(bounds);
    if (current && current !== requestedDisplay) return null;
  }
  const speed = options.speedDip ?? deps.speedDip ?? ROAM_DEFAULT_SPEED_DIP_PER_S;
  if (!finiteNumber(speed) || speed <= 0) return null;
  const resolved = resolveRoamPath(bounds, size, area, {
    ...options, spanDip: options.spanDip ?? deps.spanDip,
  });
  if (!resolved) return null;
  const { path, crossDisplay } = resolved;
  const home = crossDisplay
    ? { x: Math.round(bounds.x), y: Math.round(bounds.y) }
    : clampRoamPoint({ x: bounds.x, y: bounds.y }, size, area);
  const request: RoamMotionRequestInput = {
    movementId: options.movementId, pathDip: path, speedDip: speed,
    crossDisplay: crossDisplay || undefined, allowedDisplayId: crossDisplay ? null : requestedDisplay,
  };
  const initial = crossDisplay
    ? initialCrossDisplayTarget(path, home)
    : { targetIndex: 1, direction: 1 as const };
  const maxTurns = finiteNumber(options.maxTurns) && options.maxTurns >= 0
    ? Math.floor(options.maxTurns) : Number.POSITIVE_INFINITY;
  return {
    area, path, crossDisplay, home, speed, requestedDisplay, request,
    targetIndex: initial.targetIndex, direction: initial.direction, maxTurns,
  };
}

export type RoamTickGuard =
  | { ok: false; reason: 'window-destroyed' | 'invalid-bounds' | 'work-area-unavailable' | 'display-changed' | 'invalid-size' }
  | { ok: true; win: PetRoamWindow; area: Rect; size: { width: number; height: number } };

/** tick 前置守卫：窗口代际/工作区/显示/固定尺寸任一失效即返回停止原因。 */
export function guardRoamTick(
  win: PetRoamWindow | null,
  deps: Pick<PetRoamingDeps, 'getWorkArea' | 'getDisplayId' | 'getFixedSize'>,
  areaSnapshot: Rect | null,
  allowedDisplayId: string | null,
): RoamTickGuard {
  if (!win || win.isDestroyed()) return { ok: false, reason: 'window-destroyed' };
  const bounds = win.getBounds();
  if (![bounds.x, bounds.y, bounds.width, bounds.height].every(finiteNumber)) {
    return { ok: false, reason: 'invalid-bounds' };
  }
  const area = deps.getWorkArea(bounds);
  if (!area) return { ok: false, reason: 'work-area-unavailable' };
  if (areaSnapshot && !sameRoamRect(area, areaSnapshot)) return { ok: false, reason: 'display-changed' };
  const readDisplay = deps.getDisplayId;
  if (allowedDisplayId && readDisplay) {
    const current = readDisplay(bounds);
    if (current && current !== allowedDisplayId) return { ok: false, reason: 'display-changed' };
  }
  const size = deps.getFixedSize();
  if (!size || !(size.width > 0 && size.height > 0)) return { ok: false, reason: 'invalid-size' };
  return { ok: true, win, area, size };
}

export interface RoamStepPlan {
  position: RoamPoint;
  moved: number;
  reached: boolean;
  rect: Rect;
}

/** 朝目标推进一个 tick：计算下一位置、实际位移、是否到达与写入矩形。 */
export function planRoamStep(
  position: RoamPoint,
  target: RoamPoint,
  speedDip: number,
  tickMs: number,
  crossDisplay: boolean,
  size: { width: number; height: number },
  area: Rect,
): RoamStepPlan {
  const dx = target.x - position.x;
  const dy = target.y - position.y;
  const distance = Math.hypot(dx, dy);
  const step = speedDip * (tickMs / 1000);
  let next = target;
  let reached = true;
  if (distance > step && distance > 0.001) {
    next = {
      x: Math.round(position.x + (dx / distance) * step),
      y: Math.round(position.y + (dy / distance) * step),
    };
    reached = false;
  }
  const clamped = crossDisplay ? next : clampRoamPoint(next, size, area);
  const moved = Math.hypot(clamped.x - position.x, clamped.y - position.y);
  const rect: Rect = { x: clamped.x, y: clamped.y, width: size.width, height: size.height };
  return { position: clamped, moved, reached, rect };
}

export interface DwellTickPlan {
  remainingMs: number;
  kind: 'wait' | 'return' | 'turn';
  direction: 1 | -1;
  targetIndex: number;
  turns: number;
  endpoint: 'start' | 'end';
}

/** 端点停留每 tick 的推进：等待 / 达折返上限返航 / 翻转方向进入下一段。 */
export function planDwellTick(
  remainingMs: number,
  tickMs: number,
  targetIndex: number,
  direction: 1 | -1,
  turns: number,
  maxTurns: number,
  pathLength: number,
): DwellTickPlan {
  const nextRemainingMs = remainingMs - tickMs;
  const endpoint: 'start' | 'end' = targetIndex === 0 ? 'start' : 'end';
  if (nextRemainingMs > 0) {
    return { remainingMs: nextRemainingMs, kind: 'wait', direction, targetIndex, turns, endpoint };
  }
  if (turns >= maxTurns) {
    return { remainingMs: nextRemainingMs, kind: 'return', direction, targetIndex, turns, endpoint };
  }
  const nextDirection: 1 | -1 = direction === 1 ? -1 : 1;
  return {
    remainingMs: nextRemainingMs,
    kind: 'turn',
    direction: nextDirection,
    targetIndex: clampValue(targetIndex + nextDirection, 0, pathLength - 1),
    turns: turns + 1,
    endpoint,
  };
}
