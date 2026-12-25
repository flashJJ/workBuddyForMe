/**
 * v3.0 P1 任务栏坐立路径（v7.11 Task 2 从 PetSitController 抽出）。
 * 任务栏是工作区底边合成坐面，不做窗口枚举；保留既有轻量平滑跟随。
 */
import { clamp } from '@wbfm/shared';

export interface TaskbarRect {
  x: number;
  y: number;
  width: number;
  height: number;
}

export const TASKBAR_SIT_FOLLOW_MS = 125;
export const TASKBAR_SMOOTH_TIME_MS = 120;
export const TASKBAR_MAX_SPEED_PX_S = 6000;
export const TASKBAR_PROBE_PX = 24;
const SIDE_MARGIN = 8;
const EPSILON = 2;

export interface TaskbarSitWindow {
  isDestroyed(): boolean;
  getBounds(): TaskbarRect;
  setBounds?(bounds: TaskbarRect): void;
  setPosition(x: number, y: number): void;
}

export interface TaskbarTarget {
  handle: null;
  kind: 'taskbar';
  edgeY: number;
  left: number;
  right: number;
  offsetX: number;
  distance: number;
}

export interface TaskbarSitDeps {
  getFixedSize: () => { width: number; height: number };
  getWorkArea: (bounds: TaskbarRect) => TaskbarRect | null;
  getDisplayBounds?: (bounds: TaskbarRect) => TaskbarRect | null;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  now?: () => number;
  onSettle?: (win: TaskbarSitWindow) => void;
  beginMotion?: (win: TaskbarSitWindow) => string | null;
  endMotion?: (movementId: string) => void;
  applyBounds?: (win: TaskbarSitWindow, movementId: string, bounds: TaskbarRect) => boolean;
  log?: (message: string) => void;
}

export class TaskbarSit {
  private target: TaskbarTarget | null = null;
  private timer: ReturnType<typeof setInterval> | null = null;
  private settled = false;
  private motionId: string | null = null;

  constructor(private readonly deps: TaskbarSitDeps) {}

  isSitting(): boolean { return this.target !== null; }

  /** 计算任务栏候选（工作区底边低于显示器底边时，上沿作为坐面）。 */
  probe(bounds: TaskbarRect): TaskbarTarget | null {
    const workArea = this.deps.getWorkArea(bounds);
    const display = this.deps.getDisplayBounds?.(bounds) ?? null;
    if (!workArea || !display) return null;
    const taskbarHeight = display.y + display.height - (workArea.y + workArea.height);
    if (taskbarHeight <= 0) return null;
    const edgeY = workArea.y + workArea.height;
    const distance = Math.abs(edgeY - (bounds.y + bounds.height));
    if (distance > TASKBAR_PROBE_PX) return null;
    return {
      handle: null, kind: 'taskbar', edgeY, left: workArea.x,
      right: workArea.x + workArea.width, offsetX: bounds.x - workArea.x, distance,
    };
  }

  start(win: TaskbarSitWindow, target: TaskbarTarget): boolean {
    if (win.isDestroyed()) return false;
    if (this.deps.beginMotion) {
      const motionId = this.deps.beginMotion(win);
      if (!motionId) return false;
      this.motionId = motionId;
    }
    this.target = target;
    this.settled = false;
    this.deps.log?.(`sit taskbar edge=${Math.round(target.edgeY)}`);
    this.follow(win);
    if (this.target) this.startFollowing(win);
    return this.target !== null;
  }

  stop(): void {
    this.stopTimer();
    this.target = null;
    const motionId = this.motionId;
    this.motionId = null;
    if (motionId) this.deps.endMotion?.(motionId);
  }

  private startFollowing(win: TaskbarSitWindow): void {
    this.stopTimer();
    const setter = this.deps.setInterval ?? setInterval;
    this.timer = setter(() => this.tick(win), TASKBAR_SIT_FOLLOW_MS);
  }

  private stopTimer(): void {
    if (!this.timer) return;
    const clearer = this.deps.clearInterval ?? clearInterval;
    clearer(this.timer);
    this.timer = null;
  }

  private tick(win: TaskbarSitWindow): void {
    if (!this.target || win.isDestroyed()) {
      this.stop();
      return;
    }
    const refreshed = this.probe(win.getBounds());
    if (!refreshed) {
      this.stop();
      return;
    }
    this.target = refreshed;
    this.follow(win);
  }

  private follow(win: TaskbarSitWindow): void {
    const target = this.target;
    if (!target) return;
    const size = this.deps.getFixedSize();
    const bounds = win.getBounds();
    const display = this.deps.getDisplayBounds?.(bounds) ?? null;
    const targetY = target.edgeY - size.height;
    if (display && targetY < display.y) {
      this.stop();
      return;
    }
    const minX = Math.max(target.left + SIDE_MARGIN, display?.x ?? -Infinity);
    const maxX = Math.min(
      target.right - SIDE_MARGIN - size.width,
      display ? display.x + display.width - SIDE_MARGIN - size.width : Infinity,
    );
    const targetX = maxX >= minX
      ? Math.min(maxX, Math.max(minX, target.left + target.offsetX))
      : Math.round((target.left + target.right - size.width) / 2);
    const alpha = 1 - Math.exp(-TASKBAR_SIT_FOLLOW_MS / TASKBAR_SMOOTH_TIME_MS);
    const maxStep = TASKBAR_MAX_SPEED_PX_S * (TASKBAR_SIT_FOLLOW_MS / 1000);
    const nextX = Math.round(bounds.x + clampSymmetric(targetX - bounds.x, maxStep) * alpha);
    const nextY = Math.round(bounds.y + clampSymmetric(targetY - bounds.y, maxStep) * alpha);
    if (Math.abs(targetX - nextX) <= EPSILON && Math.abs(targetY - nextY) <= EPSILON) {
      if (!this.applyBounds(win, targetX, targetY, size)) { this.stop(); return; }
      this.settle(win);
      return;
    }
    if (!this.applyBounds(win, nextX, nextY, size)) this.stop();
  }

  private settle(win: TaskbarSitWindow): void {
    if (this.settled) return;
    this.settled = true;
    this.deps.onSettle?.(win);
  }

  private applyBounds(win: TaskbarSitWindow, x: number, y: number, size: { width: number; height: number }): boolean {
    if (this.deps.applyBounds && this.motionId) {
      return this.deps.applyBounds(win, this.motionId, { x, y, width: size.width, height: size.height });
    }
    if (win.setBounds) win.setBounds({ x, y, width: size.width, height: size.height });
    else win.setPosition(x, y);
    return true;
  }
}

/** 对称钳制到 [-limit, limit]（单步位移上限） */
function clampSymmetric(value: number, limit: number): number {
  return clamp(value, -limit, limit);
}
