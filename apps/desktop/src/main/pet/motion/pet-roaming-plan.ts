/**
 * v7.22：漫步启动规划、窗口守卫与单步推进纯函数（从 pet-roaming.ts 抽出）。
 * 控制器只保留生命周期/定时器/窗口写入，校验与位置计算集中在此。
 */
import type { Rect } from '../pet-state';
import {
  contentBoundsOf, contentPointOf, contentSizeOf, hasContentInsets, sanitizeContentInsets,
  windowPointOf, type PetContentInsets,
} from './bounds/pet-content-insets';
import {
  clampRoamPoint, clampValue, finiteNumber, initialCrossDisplayTarget, resolveRoamPath,
  sameRoamRect, ROAM_DEFAULT_SPEED_DIP_PER_S,
  type PetRoamingDeps, type PetRoamWindow, type RoamMotionRequestInput, type RoamPoint,
  type RoamStartOptions,
} from './pet-roaming-path';

interface RoamStartPlan {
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
  deps: Pick<PetRoamingDeps, 'speedDip' | 'spanDip' | 'getDisplayId' | 'getContentInsets'>,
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
  // 真机修复：路径/底边/夹紧都以可见 VRM 内容框为准（窗口坐标 = 内容坐标 - 内缩）
  const insets = sanitizeContentInsets(deps.getContentInsets?.() ?? null, size);
  const contentSize = contentSizeOf(size, insets);
  const contentBounds = contentBoundsOf(bounds, insets);
  const contentPathDip = options.pathDip?.map((p) => contentPointOf(p, insets));
  const resolved = resolveRoamPath(contentBounds, contentSize, area, {
    ...options,
    ...(contentPathDip ? { pathDip: contentPathDip } : {}),
    spanDip: options.spanDip ?? deps.spanDip,
  });
  if (!resolved) return null;
  const { crossDisplay } = resolved;
  const path = resolved.path.map((p) => {
    const w = windowPointOf(p, insets);
    return { x: Math.round(w.x), y: Math.round(w.y) };
  });
  const homeContent = crossDisplay
    ? { x: Math.round(contentBounds.x), y: Math.round(contentBounds.y) }
    : clampRoamPoint({ x: contentBounds.x, y: contentBounds.y }, contentSize, area);
  const homeWindow = windowPointOf(homeContent, insets);
  const home = { x: Math.round(homeWindow.x), y: Math.round(homeWindow.y) };
  const request: RoamMotionRequestInput = {
    movementId: options.movementId, pathDip: path, speedDip: speed,
    crossDisplay: crossDisplay || undefined, allowedDisplayId: crossDisplay ? null : requestedDisplay,
    ...(hasContentInsets(insets) ? { contentInsets: insets } : {}),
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

type RoamTickGuard =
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

interface RoamStepPlan {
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
  contentInsets: PetContentInsets | null = null,
): RoamStepPlan {
  // 有可见内容框内缩时：位置仍以窗口左上角对外，但推进/夹紧在内容框坐标内完成
  const insets = sanitizeContentInsets(contentInsets, size);
  const contentPos = contentPointOf(position, insets);
  const contentTarget = contentPointOf(target, insets);
  const dx = contentTarget.x - contentPos.x;
  const dy = contentTarget.y - contentPos.y;
  const distance = Math.hypot(dx, dy);
  const step = speedDip * (tickMs / 1000);
  let next = contentTarget;
  let reached = true;
  if (distance > step && distance > 0.001) {
    next = {
      x: Math.round(contentPos.x + (dx / distance) * step),
      y: Math.round(contentPos.y + (dy / distance) * step),
    };
    reached = false;
  }
  const clampedContent = crossDisplay
    ? next
    : clampRoamPoint(next, contentSizeOf(size, insets), area);
  const moved = Math.hypot(clampedContent.x - contentPos.x, clampedContent.y - contentPos.y);
  const windowPos = windowPointOf(clampedContent, insets);
  const clamped = { x: Math.round(windowPos.x), y: Math.round(windowPos.y) };
  const rect: Rect = { x: clamped.x, y: clamped.y, width: size.width, height: size.height };
  return { position: clamped, moved, reached, rect };
}

interface DwellTickPlan {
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
