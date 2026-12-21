/**
 * v7.8 Task 4：主进程底部安全通道漫步控制器（定时器/时钟/窗口/仲裁钩子均注入）。
 * 持续往返 + 端点停留/转向事件 + 暂停恢复 + 安全归位；写入经 writeBounds（生产为仲裁者）。
 */
import type { Rect } from '../pet-state';
import {
  clampRoamPoint, clampValue, finiteNumber, initialCrossDisplayTarget, resolveRoamPath,
  ROAM_DEFAULT_DWELL_MS, ROAM_DEFAULT_SPEED_DIP_PER_S, sameRoamRect, ROAM_TICK_MS,
  type PetRoamWindow, type PetRoamingDeps, type RoamMotionRequestInput, type RoamPoint,
  type RoamSnapshot, type RoamStartOptions, type RoamState,
} from './pet-roaming-path';

export * from './pet-roaming-path';

export class PetRoamingController {
  private timer: ReturnType<typeof setInterval> | null = null;
  private state: RoamState = 'idle';
  private pausedFrom: 'moving' | 'dwelling' | 'returning' | null = null;
  private pausedReason: string | null = null;
  private stopReason: string | null = null;
  private win: PetRoamWindow | null = null;
  private movementId: string | null = null;
  private position: RoamPoint = { x: 0, y: 0 };
  private home: RoamPoint = { x: 0, y: 0 };
  private path: RoamPoint[] = [];
  private targetIndex = 0;
  private direction: 1 | -1 = 1;
  private turns = 0;
  private distanceMovedDip = 0;
  private writeCount = 0;
  private dwellRemainingMs = 0;
  private dwellOverride: number | undefined;
  private speedDip = ROAM_DEFAULT_SPEED_DIP_PER_S;
  private readonly tickMs: number;
  private readonly dwellMs: number;
  private areaSnapshot: Rect | null = null;
  private allowedDisplayId: string | null = null;
  private crossDisplay = false; private oneWay = false;
  private maxTurns = Number.POSITIVE_INFINITY;
  private seq = 0;

  constructor(private readonly deps: PetRoamingDeps) {
    this.tickMs = Math.max(1, deps.tickMs ?? ROAM_TICK_MS);
    this.dwellMs = Math.max(0, deps.dwellMs ?? ROAM_DEFAULT_DWELL_MS);
  }

  isActive(): boolean {
    return this.state === 'moving' || this.state === 'dwelling' || this.state === 'returning' || this.state === 'paused';
  }

  start(win: PetRoamWindow | null, options: RoamStartOptions = {}): boolean {
    if (!win || win.isDestroyed()) return false;
    if (this.isActive()) this.stop('restart');
    const bounds = win.getBounds();
    if (![bounds.x, bounds.y, bounds.width, bounds.height].every(finiteNumber)) return false;
    const size = this.deps.getFixedSize();
    if (!size || !(size.width > 0 && size.height > 0)) return false;
    const area = this.deps.getWorkArea(bounds);
    if (!area) return false;
    const readDisplay = this.deps.getDisplayId;
    const requestedDisplay = options.allowedDisplayId !== undefined
      ? options.allowedDisplayId : readDisplay?.(bounds) ?? null;
    if (requestedDisplay && readDisplay) {
      const current = readDisplay(bounds);
      if (current && current !== requestedDisplay) return false;
    }
    const speed = options.speedDip ?? this.deps.speedDip ?? ROAM_DEFAULT_SPEED_DIP_PER_S;
    if (!finiteNumber(speed) || speed <= 0) return false;
    const resolved = resolveRoamPath(bounds, size, area, {
      ...options, spanDip: options.spanDip ?? this.deps.spanDip,
    });
    if (!resolved) return false;
    const { path, crossDisplay } = resolved;
    const home = crossDisplay
      ? { x: Math.round(bounds.x), y: Math.round(bounds.y) }
      : clampRoamPoint({ x: bounds.x, y: bounds.y }, size, area);
    const request: RoamMotionRequestInput = {
      movementId: options.movementId, pathDip: path, speedDip: speed,
      crossDisplay: crossDisplay || undefined, allowedDisplayId: crossDisplay ? null : requestedDisplay };
    let id: string | null;
    if (this.deps.beginMotion) {
      id = this.deps.beginMotion(win, request);
      if (!id) return false;
    } else {
      id = options.movementId ?? `roam-local-${++this.seq}`;
    }
    this.win = win;
    this.movementId = id;
    this.crossDisplay = crossDisplay; this.allowedDisplayId = crossDisplay ? null : requestedDisplay;
    this.areaSnapshot = crossDisplay ? null : area;
    this.position = home;
    this.home = home;
    this.path = path;
    if (crossDisplay) {
      const start = initialCrossDisplayTarget(path, home);
      this.targetIndex = start.targetIndex; this.direction = start.direction;
    } else { this.targetIndex = 1; this.direction = 1; }
    this.turns = 0;
    this.distanceMovedDip = 0;
    this.writeCount = 0;
    this.dwellRemainingMs = 0;
    this.dwellOverride = options.dwellMs;
    this.oneWay = options.oneWay === true;
    this.maxTurns = finiteNumber(options.maxTurns) && options.maxTurns >= 0
      ? Math.floor(options.maxTurns) : Number.POSITIVE_INFINITY;
    this.speedDip = speed;
    this.pausedFrom = null;
    this.pausedReason = null;
    this.stopReason = null;
    this.state = 'moving';
    this.startTimer();
    this.emitState();
    return true;
  }

  pause(reason = 'paused'): boolean {
    if (this.state === 'paused') { this.pausedReason = reason; return true; }
    if (this.state !== 'moving' && this.state !== 'dwelling' && this.state !== 'returning') return false;
    this.pausedFrom = this.state;
    this.pausedReason = reason;
    this.state = 'paused';
    this.stopTimer();
    this.emitState();
    return true;
  }

  resume(): boolean {
    if (this.state !== 'paused' || !this.pausedFrom) return false;
    this.state = this.pausedFrom;
    this.pausedFrom = null;
    this.pausedReason = null;
    this.startTimer();
    this.emitState();
    return true;
  }

  /** 安全归位：返回本次启动前 home（仍受工作区/显示/窗口代际校验）。 */
  returnHome(): boolean {
    if (!this.isActive()) return false;
    if (this.state === 'paused') {
      this.state = 'returning';
      this.pausedFrom = null;
      this.pausedReason = null;
      this.startTimer();
      this.emitState();
      return true;
    }
    this.state = 'returning';
    this.emitState();
    return true;
  }

  stop(reason = 'stopped'): void {
    this.stopTimer();
    this.releaseMotion(reason);
    this.state = 'stopped';
    this.stopReason = reason;
    this.pausedFrom = null;
    this.pausedReason = null;
    this.emitState();
  }

  snapshot(): RoamSnapshot {
    return {
      state: this.state, movementId: this.movementId, position: { ...this.position },
      home: { ...this.home }, path: this.path.map((p) => ({ ...p })), targetIndex: this.targetIndex,
      direction: this.direction, turns: this.turns, stopReason: this.stopReason,
      pausedReason: this.pausedReason, distanceMovedDip: this.distanceMovedDip, writeCount: this.writeCount,
      speedDip: this.speedDip,
    };
  }

  private releaseMotion(reason: string): void {
    const id = this.movementId;
    this.movementId = null;
    if (id) this.deps.endMotion?.(id, reason);
  }

  private startTimer(): void {
    this.stopTimer();
    const setter = this.deps.setInterval ?? setInterval;
    this.timer = setter(() => this.tick(), this.tickMs);
  }

  private stopTimer(): void {
    if (this.timer === null) return;
    const clearer = this.deps.clearInterval ?? clearInterval;
    clearer(this.timer);
    this.timer = null;
  }

  private tick(): void {
    if (this.state === 'idle' || this.state === 'stopped' || this.state === 'paused') return;
    const win = this.win;
    if (!win || win.isDestroyed()) { this.finish('window-destroyed'); return; }
    const bounds = win.getBounds();
    if (![bounds.x, bounds.y, bounds.width, bounds.height].every(finiteNumber)) { this.finish('invalid-bounds'); return; }
    const area = this.deps.getWorkArea(bounds);
    if (!area) { this.finish('work-area-unavailable'); return; }
    if (this.areaSnapshot && !sameRoamRect(area, this.areaSnapshot)) { this.finish('display-changed'); return; }
    const readDisplay = this.deps.getDisplayId;
    if (this.allowedDisplayId && readDisplay) {
      const current = readDisplay(bounds);
      if (current && current !== this.allowedDisplayId) { this.finish('display-changed'); return; }
    }
    const size = this.deps.getFixedSize();
    if (!size || !(size.width > 0 && size.height > 0)) { this.finish('invalid-size'); return; }
    if (this.state === 'dwelling') {
      this.dwellRemainingMs -= this.tickMs;
      if (this.dwellRemainingMs > 0) return;
      const atIndex = this.targetIndex;
      const endpoint: 'start' | 'end' = atIndex === 0 ? 'start' : 'end';
      if (this.turns >= this.maxTurns) {
        this.state = 'returning';
        this.emitState();
        return;
      }
      this.direction = this.direction === 1 ? -1 : 1;
      this.targetIndex = clampValue(atIndex + this.direction, 0, this.path.length - 1);
      this.state = 'moving';
      this.turns += 1;
      this.deps.onTurn?.({
        type: 'turn', movementId: this.movementId ?? '', direction: this.direction,
        endpoint, at: { ...this.position }, atMs: this.now(),
      });
      this.emitState();
      return;
    }
    const returning = this.state === 'returning';
    const target = returning ? this.home : this.path[this.targetIndex];
    if (!target) { this.finish('path-missing'); return; }
    const dx = target.x - this.position.x;
    const dy = target.y - this.position.y;
    const distance = Math.hypot(dx, dy);
    const step = this.speedDip * (this.tickMs / 1000);
    let next = target;
    let reached = true;
    if (distance > step && distance > 0.001) {
      next = {
        x: Math.round(this.position.x + (dx / distance) * step),
        y: Math.round(this.position.y + (dy / distance) * step),
      };
      reached = false;
    }
    const clamped = this.crossDisplay ? next : clampRoamPoint(next, size, area);
    const moved = Math.hypot(clamped.x - this.position.x, clamped.y - this.position.y);
    const rect: Rect = { x: clamped.x, y: clamped.y, width: size.width, height: size.height };
    if (!this.write(win, rect)) { this.finish('write-rejected'); return; }
    this.position = clamped;
    this.distanceMovedDip += moved;
    this.writeCount += 1;
    this.deps.onStep?.({
      type: 'step', movementId: this.movementId ?? '', position: { ...clamped },
      direction: this.direction, state: this.state, atMs: this.now(),
    });
    if (!reached) return;
    if (returning) { this.finish('returned', true); return; }
    if (this.oneWay && this.targetIndex >= this.path.length - 1) { this.finish('arrived'); return; }
    if (this.targetIndex === 0 || this.targetIndex === this.path.length - 1) {
      this.state = 'dwelling';
      this.dwellRemainingMs = this.dwellOverride ?? this.dwellMs;
      this.emitState();
      return;
    }
    this.targetIndex = clampValue(this.targetIndex + this.direction, 0, this.path.length - 1);
  }

  private write(win: PetRoamWindow, rect: Rect): boolean {
    if (this.deps.writeBounds && this.movementId) return this.deps.writeBounds(win, this.movementId, rect);
    try {
      if (typeof win.setBounds === 'function') win.setBounds(rect);
      else if (typeof win.setPosition === 'function') win.setPosition(rect.x, rect.y);
      else return false;
      return true;
    } catch {
      return false;
    }
  }

  private finish(reason: string, returned = false): void {
    this.stopTimer();
    this.releaseMotion(reason);
    this.state = returned ? 'idle' : 'stopped';
    this.stopReason = reason;
    this.pausedFrom = null;
    this.pausedReason = null;
    this.deps.log?.(`finish reason=${reason} returned=${returned}`);
    this.emitState();
    if (returned) this.deps.onReturned?.();
  }

  private emitState(): void {
    this.deps.onStateChange?.(this.snapshot());
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
