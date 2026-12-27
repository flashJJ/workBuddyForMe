/**
 * v7.8 Task 4：主进程底部安全通道漫步控制器（定时器/时钟/窗口/仲裁钩子均注入）。
 * 持续往返 + 端点停留/转向事件 + 暂停恢复 + 安全归位；写入经 writeBounds（生产为仲裁者）。
 */
import type { Rect } from '../pet-state';
import {
  clampValue, ROAM_DEFAULT_DWELL_MS, ROAM_DEFAULT_SPEED_DIP_PER_S, ROAM_TICK_MS,
  type PetRoamWindow, type PetRoamingDeps, type RoamPoint,
  type RoamSnapshot, type RoamStartOptions, type RoamState,
} from './pet-roaming-path';
import { guardRoamTick, planDwellTick, planRoamStart, planRoamStep } from './pet-roaming-plan';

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
  private turnDelayRemainingMs = 0;
  private readonly turnDelayMs: number;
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
    this.turnDelayMs = Math.max(0, deps.turnDelayMs ?? 0);
  }

  isActive(): boolean {
    return this.state === 'moving' || this.state === 'dwelling' || this.state === 'returning' || this.state === 'paused';
  }

  start(win: PetRoamWindow | null, options: RoamStartOptions = {}): boolean {
    if (!win || win.isDestroyed()) return false;
    if (this.isActive()) this.stop('restart');
    const plan = planRoamStart(
      win.getBounds(),
      () => this.deps.getFixedSize(),
      (bounds) => this.deps.getWorkArea(bounds),
      options,
      this.deps,
    );
    if (!plan) return false;
    let id: string | null;
    if (this.deps.beginMotion) {
      id = this.deps.beginMotion(win, plan.request);
      if (!id) return false;
    } else {
      id = options.movementId ?? `roam-local-${++this.seq}`;
    }
    this.win = win;
    this.movementId = id;
    this.crossDisplay = plan.crossDisplay; this.allowedDisplayId = plan.crossDisplay ? null : plan.requestedDisplay;
    this.areaSnapshot = plan.crossDisplay ? null : plan.area;
    this.position = plan.home;
    this.home = plan.home;
    this.path = plan.path;
    this.targetIndex = plan.targetIndex; this.direction = plan.direction;
    this.turns = 0;
    this.distanceMovedDip = 0;
    this.writeCount = 0;
    this.dwellRemainingMs = 0;
    this.turnDelayRemainingMs = this.turnDelayMs;
    this.dwellOverride = options.dwellMs;
    this.oneWay = options.oneWay === true;
    this.maxTurns = plan.maxTurns;
    this.speedDip = plan.speed;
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
    // 真机修复：返航前先面向 home 并等待转身动画完成
    this.faceHomeDirection();
    this.turnDelayRemainingMs = this.turnDelayMs;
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
    const guard = guardRoamTick(this.win, this.deps, this.areaSnapshot, this.allowedDisplayId);
    if (!guard.ok) { this.finish(guard.reason); return; }
    const { win, area, size } = guard;
    if (this.state === 'dwelling') {
      const dwell = planDwellTick(
        this.dwellRemainingMs, this.tickMs, this.targetIndex,
        this.direction, this.turns, this.maxTurns, this.path.length,
      );
      this.dwellRemainingMs = dwell.remainingMs;
      if (dwell.kind === 'wait') return;
      if (dwell.kind === 'return') {
        this.state = 'returning';
        this.faceHomeDirection();
        this.turnDelayRemainingMs = this.turnDelayMs;
        this.emitState();
        return;
      }
      this.direction = dwell.direction; this.targetIndex = dwell.targetIndex;
      this.state = 'moving'; this.turns = dwell.turns;
      // 真机修复：先播放转身，等转身动画完成后再开始移动窗口
      this.turnDelayRemainingMs = this.turnDelayMs;
      this.deps.onTurn?.({
        type: 'turn', movementId: this.movementId ?? '', direction: this.direction,
        endpoint: dwell.endpoint, at: { ...this.position }, atMs: this.now(),
      });
      this.emitState();
      return;
    }
    // 起步/折返：转身动画未结束前原地等待，不写窗口位置
    if (this.turnDelayRemainingMs > 0) {
      this.turnDelayRemainingMs = Math.max(0, this.turnDelayRemainingMs - this.tickMs);
      return;
    }
    const returning = this.state === 'returning';
    const target = returning ? this.home : this.path[this.targetIndex];
    if (!target) { this.finish('path-missing'); return; }
    const step = planRoamStep(
      this.position, target, this.speedDip, this.tickMs, this.crossDisplay, size, area,
      this.deps.getContentInsets?.() ?? null,
    );
    if (!this.write(win, step.rect)) { this.finish('write-rejected'); return; }
    this.position = step.position;
    this.distanceMovedDip += step.moved;
    this.writeCount += 1;
    this.deps.onStep?.({
      type: 'step', movementId: this.movementId ?? '', position: { ...step.position },
      direction: this.direction, state: this.state, atMs: this.now(),
    });
    if (!step.reached) return;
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

  /** 真机修复：返航方向面向 home（模型只支持左右朝向） */
  private faceHomeDirection(): void {
    const dx = this.home.x - this.position.x;
    if (dx > 0.5) this.direction = 1;
    else if (dx < -0.5) this.direction = -1;
  }

  private emitState(): void {
    this.deps.onStateChange?.(this.snapshot());
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
