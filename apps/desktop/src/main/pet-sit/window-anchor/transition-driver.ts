/**
 * v7.11 Task 3：窗口边缘转场驱动（接入 v7.8 唯一 WindowMotionArbiter，不新建并行写循环）。
 * - 优先级经 arbiter 'transition' 源（低于 drag/throw/sit，高于 task/roam）；
 * - 水平安全点移动后以 reposition 重定位（不伪装垂直行走）；跨屏/不可达由 planner 取消；
 * - 所有定时回调绑定 runGeneration + petWindowGeneration；用户接管/停止/旧代际后不得再写窗。
 */
import type { AnchorEdge, DipRect } from '../window-anchor-types';
import type { PetWindowAnchorReason } from '@wbfm/shared/pet';
import type { EdgeTransitionPlan } from './transition';
import type { WindowEdgeTransitionEvent } from './transition-events';

export interface TransitionDriveWindow {
  isDestroyed(): boolean;
  getBounds(): DipRect;
  setBounds?(bounds: DipRect): void;
  setPosition?(x: number, y: number): void;
}

export interface WindowEdgeTransitionDriverDeps {
  beginMotion?: (win: TransitionDriveWindow) => string | null;
  endMotion?: (movementId: string) => void;
  applyBounds?: (win: TransitionDriveWindow, movementId: string, bounds: DipRect) => boolean;
  fadeOut?: (win: TransitionDriveWindow) => void;
  fadeIn?: (win: TransitionDriveWindow) => void;
  getPetWindowGeneration?: () => number;
  now?: () => number;
  setInterval?: typeof setInterval;
  clearInterval?: typeof clearInterval;
  intervalMs?: number;
  maxSpeedDipPerSec?: number;
  onStateChange?: (event: WindowEdgeTransitionEvent) => void;
}

export interface TransitionStartMeta {
  edge: AnchorEdge;
  anchorGeneration: number;
  petWindowGeneration: number;
}

/** 仲裁停止原因 → 共享锚点事件原因（写失败/代际/关闭等保留准确语义，预抢占视为用户接管）。 */
export function mapMotionStopToAnchorReason(
  reason: 'preempted' | 'window-changed' | 'close' | 'stopped' | 'display-changed' | 'error' | 'quit',
): PetWindowAnchorReason {
  switch (reason) {
    case 'error': return 'write-failed';
    case 'window-changed': return 'window-generation-change';
    case 'display-changed': return 'display-changed';
    case 'close': return 'window-closed';
    case 'quit': return 'stopped';
    case 'preempted': return 'user-takeover';
    default: return 'stopped';
  }
}

export class WindowEdgeTransitionDriver {
  private readonly intervalMs: number;
  private readonly maxStep: number;
  private runGeneration = 0;
  private active = false;
  private win: TransitionDriveWindow | null = null;
  private plan: EdgeTransitionPlan | null = null;
  private meta: TransitionStartMeta | null = null;
  private stepIndex = 0;
  private movementId: string | null = null;
  private petSize = { width: 0, height: 0 };
  private timer: ReturnType<typeof setInterval> | null = null;
  private fading = false;

  constructor(private readonly deps: WindowEdgeTransitionDriverDeps) {
    this.intervalMs = Math.max(1, deps.intervalMs ?? 50);
    const speed = deps.maxSpeedDipPerSec ?? 6000;
    this.maxStep = Math.max(1, (speed * this.intervalMs) / 1000);
  }

  isActive(): boolean { return this.active; }
  getMovementId(): string | null { return this.movementId; }

  /** 规划阶段被拒绝/目标过期时广播 cancelled 状态（不获取仲裁、不写窗）。 */
  reportRejected(win: TransitionDriveWindow, meta: TransitionStartMeta, reason: PetWindowAnchorReason): void {
    const event: WindowEdgeTransitionEvent = {
      status: 'detached',
      reason,
      edge: meta.edge,
      movementId: null,
      petWindowGeneration: meta.petWindowGeneration,
      anchorGeneration: meta.anchorGeneration,
      stepIndex: 0,
      stepCount: 0,
      actualBounds: win && !win.isDestroyed() ? safeBounds(win) : null,
      targetBounds: null,
      timestamp: this.deps.now?.() ?? Date.now(),
    };
    try { this.deps.onStateChange?.(event); } catch { /* 状态回调失败不影响取消结果 */ }
  }

  start(win: TransitionDriveWindow, plan: EdgeTransitionPlan, meta: TransitionStartMeta): boolean {
    if (!win || win.isDestroyed() || !plan || plan.status !== 'planned' || plan.steps.length === 0) {
      return false;
    }
    if (!Number.isInteger(meta.anchorGeneration) || meta.anchorGeneration <= 0) return false;
    if (this.active) this.stop('replaced');
    let motionId: string | null = null;
    if (this.deps.beginMotion) {
      motionId = this.deps.beginMotion(win);
      if (!motionId) {
        this.emit('detached', 'motion-denied', 0);
        return false;
      }
    }
    const bounds = safeBounds(win);
    if (!bounds) {
      if (motionId) this.deps.endMotion?.(motionId);
      return false;
    }
    this.runGeneration += 1;
    this.win = win;
    this.plan = plan;
    this.meta = meta;
    this.stepIndex = 0;
    this.movementId = motionId;
    this.petSize = { width: bounds.width, height: bounds.height };
    this.active = true;
    this.fading = false;
    if (plan.mode === 'fade-reposition') {
      this.fading = true;
      try { this.deps.fadeOut?.(win); } catch { /* 淡出失败继续安全重定位 */ }
    }
    this.emit('transitioning', null, 0);
    const gen = this.runGeneration;
    const setter = this.deps.setInterval ?? setInterval;
    this.timer = setter(() => this.tick(gen), this.intervalMs);
    return true;
  }

  /** 立即取消/被抢占：同步释放仲裁并清理 timer；返回是否原本处于转场。 */
  stop(reason: PetWindowAnchorReason = 'stopped'): boolean {
    if (!this.active) return false;
    this.runGeneration += 1;
    this.clearTimer();
    const win = this.win;
    if (this.fading && win && !win.isDestroyed()) {
      try { this.deps.fadeIn?.(win); } catch { /* 恢复不透明失败不阻断停止 */ }
    }
    this.fading = false;
    const motionId = this.movementId;
    const plan = this.plan;
    this.movementId = null;
    this.active = false;
    this.win = null;
    this.plan = null;
    if (motionId) this.deps.endMotion?.(motionId);
    this.emitFor(win, 'detached', reason, this.stepIndex, plan);
    return true;
  }

  private tick(gen: number): void {
    if (!this.active || gen !== this.runGeneration || !this.win || !this.plan || !this.meta) return;
    if (this.win.isDestroyed()) { this.stop('window-closed'); return; }
    const petGen = this.deps.getPetWindowGeneration?.();
    if (petGen !== undefined && petGen !== this.meta.petWindowGeneration) {
      this.stop('window-generation-change');
      return;
    }
    const step = this.plan.steps[this.stepIndex];
    if (!step) return this.finish();
    const current = safeBounds(this.win);
    if (!current) { this.stop('window-closed'); return; }
    if (step.kind === 'walk-horizontal') {
      const dx = step.to.x - current.x;
      const nextX = Math.abs(dx) <= this.maxStep ? step.to.x : current.x + Math.sign(dx) * this.maxStep;
      if (!this.write({ x: Math.round(nextX), y: Math.round(step.to.y), ...this.petSize })) {
        this.stop('write-failed');
        return;
      }
      if (Math.abs(step.to.x - nextX) <= 0.5) {
        this.stepIndex += 1;
        this.emit('transitioning', null, this.stepIndex);
      }
      return;
    }
    if (!this.write({
      x: Math.round(step.to.x), y: Math.round(step.to.y), ...this.petSize,
    })) {
      this.stop('write-failed');
      return;
    }
    if (this.fading && this.win && !this.win.isDestroyed()) {
      try { this.deps.fadeIn?.(this.win); } catch { /* 恢复不透明失败不阻断完成 */ }
    }
    this.fading = false;
    this.stepIndex += 1;
    this.finish();
  }

  private finish(): void {
    if (!this.active) return;
    this.runGeneration += 1;
    this.clearTimer();
    const win = this.win;
    const motionId = this.movementId;
    const plan = this.plan;
    this.movementId = null;
    this.active = false;
    this.win = null;
    this.plan = null;
    if (motionId) this.deps.endMotion?.(motionId);
    this.emitFor(win, 'attached', null, this.stepIndex, plan);
  }

  private write(bounds: DipRect): boolean {
    const win = this.win;
    if (!win || win.isDestroyed()) return false;
    try {
      if (this.deps.applyBounds && this.movementId) {
        return this.deps.applyBounds(win, this.movementId, bounds);
      }
      if (win.setBounds) win.setBounds(bounds);
      else if (win.setPosition) win.setPosition(bounds.x, bounds.y);
      else return false;
      return true;
    } catch {
      return false;
    }
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    const clearer = this.deps.clearInterval ?? clearInterval;
    clearer(this.timer);
    this.timer = null;
  }

  private emit(status: WindowEdgeTransitionEvent['status'], reason: PetWindowAnchorReason | null, step: number): void {
    this.emitFor(this.win, status, reason, step);
  }

  private emitFor(
    win: TransitionDriveWindow | null,
    status: WindowEdgeTransitionEvent['status'],
    reason: PetWindowAnchorReason | null,
    step: number,
    plan: EdgeTransitionPlan | null = this.plan,
  ): void {
    const event: WindowEdgeTransitionEvent = {
      status,
      reason,
      edge: this.meta?.edge ?? null,
      movementId: this.movementId,
      petWindowGeneration: this.meta?.petWindowGeneration ?? this.deps.getPetWindowGeneration?.() ?? 0,
      anchorGeneration: this.meta?.anchorGeneration ?? 0,
      stepIndex: step,
      stepCount: plan?.steps.length ?? 0,
      actualBounds: win && !win.isDestroyed() ? safeBounds(win) : null,
      targetBounds: plan?.targetPetRect ? { ...plan.targetPetRect } : null,
      timestamp: this.deps.now?.() ?? Date.now(),
    };
    try { this.deps.onStateChange?.(event); } catch { /* 状态回调失败不影响移动 */ }
  }
}

function safeBounds(win: TransitionDriveWindow): DipRect | null {
  try {
    const b = win.getBounds();
    return [b.x, b.y, b.width, b.height].every((n) => typeof n === 'number' && Number.isFinite(n))
      ? { ...b } : null;
  } catch {
    return null;
  }
}
