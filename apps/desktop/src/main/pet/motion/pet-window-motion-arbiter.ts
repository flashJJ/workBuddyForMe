/**
 * v7.8 Task 4：主进程窗口移动仲裁者（契约/类型见 pet-motion-contracts）。
 * 同一时刻只允许一个活动移动源；按 windowGeneration+movementId 拒绝过期写入；
 * 写频率 ≤30Hz 合并、固定尺寸并夹进工作区；窗口/时钟/定时器均可注入。
 */
import { PET_EDGE_MARGIN, type Rect } from '../pet-state';
import {
  PET_MOTION_MIN_INTERVAL_MS, PET_MOTION_PRIORITY, validMotionRequest,
  type MotionRequestOptions, type MotionRequestResult, type MotionStopReason,
  type PetMotionArbiterSnapshot, type PetMotionSource, type PetMotionWindow,
  type PetWindowMotionArbiterDeps, type WindowMotionRequest,
} from './pet-motion-contracts';

export * from './pet-motion-contracts';

interface ActiveMotion {
  request: WindowMotionRequest;
  priority: number;
  options: MotionRequestOptions;
}
interface PendingWrite {
  win: PetMotionWindow;
  movementId: string;
  windowGeneration: number;
  bounds: Rect;
}
const finite = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

export class PetWindowMotionArbiter {
  private win: PetMotionWindow | null = null;
  private generation = 0;
  private active: ActiveMotion | null = null;
  private handlers = new Map<PetMotionSource, (reason: MotionStopReason) => void>();
  private pausedReason: string | null = null;
  private epoch = 0;
  private lastWriteAt = -Infinity;
  private writeCount = 0;
  private coalescedWrites = 0;
  private rejectedWrites = 0;
  private writeErrors = 0;
  private pending: PendingWrite | null = null;
  private pendingTimer: ReturnType<typeof setTimeout> | null = null;
  private readonly minIntervalMs: number;

  constructor(private readonly deps: PetWindowMotionArbiterDeps) {
    this.minIntervalMs = Math.max(1, deps.minIntervalMs ?? PET_MOTION_MIN_INTERVAL_MS);
  }

  registerStopHandler(source: PetMotionSource, stop: (reason: MotionStopReason) => void): void {
    this.handlers.set(source, stop);
  }

  /** 绑定当前窗口与代际；窗口变化/关闭时旧请求全部失效并停止。 */
  setWindow(win: PetMotionWindow | null, windowGeneration: number): void {
    const changed = win !== this.win || windowGeneration !== this.generation;
    if (changed && this.active) this.stopAll('window-changed');
    if (changed) this.clearPending();
    this.win = win;
    this.generation = Number.isInteger(windowGeneration) ? windowGeneration : 0;
  }

  currentWindowGeneration(): number { return this.generation; }
  currentWindow(): PetMotionWindow | null { return this.win; }
  activeRequest(): WindowMotionRequest | null { return this.active?.request ?? null; }
  isPaused(): boolean { return this.pausedReason !== null; }

  /** 申请移动租约：重复同 id 幂等；生成代际/显示/优先级不符拒绝；同级或更高可抢占。 */
  begin(request: WindowMotionRequest, options: MotionRequestOptions = {}): MotionRequestResult {
    const invalid = validMotionRequest(request);
    if (invalid) return { ok: false, reason: invalid };
    if (!this.win || this.win.isDestroyed()) return { ok: false, reason: 'window-unavailable' };
    if (request.windowGeneration !== this.generation) return { ok: false, reason: 'stale-generation' };
    if (request.allowedDisplayId && this.deps.getDisplayId) {
      const currentDisplay = this.deps.getDisplayId(this.win.getBounds());
      if (currentDisplay && currentDisplay !== request.allowedDisplayId) {
        return { ok: false, reason: 'display-mismatch' };
      }
    }
    const priority = request.priority ?? PET_MOTION_PRIORITY[request.source];
    const current = this.active;
    if (current) {
      if (current.request.movementId === request.movementId) {
        if (current.request.source === request.source &&
            current.request.windowGeneration === request.windowGeneration) {
          return { ok: true, idempotent: true };
        }
        return { ok: false, reason: 'movement-id-conflict' };
      }
      if (priority < current.priority) return { ok: false, reason: 'lower-priority' };
      this.interruptActive('preempted');
    }
    this.active = { request: { ...request, priority }, priority, options };
    this.pausedReason = null;
    this.epoch += 1;
    return { ok: true };
  }

  /** 释放自己持有的租约（不回调 onStop，调用方自身停止）。 */
  release(movementId: string): boolean {
    if (!this.active || this.active.request.movementId !== movementId) return false;
    this.flushPendingIfAllowed();
    this.clearPending();
    this.active = null;
    this.pausedReason = null;
    this.epoch += 1;
    return true;
  }

  /** 抢占/关闭/退出：停止当前活动源并回调其 stop。 */
  stopAll(reason: MotionStopReason = 'stopped'): boolean {
    if (!this.active) { this.clearPending(); return false; }
    this.interruptActive(reason);
    return true;
  }

  pause(reason = 'paused'): boolean {
    const active = this.active;
    if (!active) return false;
    if (this.pausedReason === reason) return true;
    this.pausedReason = reason;
    this.clearPending();
    active.options.onPause?.(reason);
    this.deps.log?.(`pause ${active.request.movementId} reason=${reason}`);
    return true;
  }

  resume(): boolean {
    const active = this.active;
    if (!active || this.pausedReason === null) return false;
    this.pausedReason = null;
    active.options.onResume?.();
    this.deps.log?.(`resume ${active.request.movementId}`);
    return true;
  }

  /** 仅活动源且未暂停、窗口/代际一致时可写；≤30Hz 合并、固定尺寸并夹进工作区。 */
  writeBounds(win: PetMotionWindow, movementId: string, requested: Rect): boolean {
    const active = this.active;
    if (!active || active.request.movementId !== movementId || this.pausedReason !== null) {
      this.rejectedWrites += 1;
      return false;
    }
    if (!this.isCurrentWindow(win, active.request.windowGeneration)) {
      this.rejectedWrites += 1;
      return false;
    }
    if (active.request.allowedDisplayId && this.deps.getDisplayId) {
      const display = this.deps.getDisplayId(win.getBounds());
      if (display && display !== active.request.allowedDisplayId) {
        this.stopAll('display-changed');
        this.rejectedWrites += 1;
        return false;
      }
    }
    const normalized = this.normalizeBounds(win, requested);
    if (!normalized) {
      this.writeErrors += 1;
      this.stopAll('error');
      return false;
    }
    if (this.now() - this.lastWriteAt >= this.minIntervalMs) {
      this.clearPending();
      return this.applyWrite(win, normalized, active);
    }
    this.pending = { win, movementId, windowGeneration: active.request.windowGeneration, bounds: normalized };
    this.coalescedWrites += 1;
    this.schedulePending();
    return true;
  }

  snapshot(): PetMotionArbiterSnapshot {
    return {
      active: this.active ? { ...this.active.request } : null,
      paused: this.pausedReason !== null, pausedReason: this.pausedReason, epoch: this.epoch,
      writeCount: this.writeCount, coalescedWrites: this.coalescedWrites,
      rejectedWrites: this.rejectedWrites, writeErrors: this.writeErrors,
      pendingWrite: this.pending !== null, windowGeneration: this.generation,
      minIntervalMs: this.minIntervalMs,
    };
  }

  private interruptActive(reason: MotionStopReason): void {
    const target = this.active;
    if (!target) return;
    this.clearPending();
    this.active = null;
    this.pausedReason = null;
    this.epoch += 1;
    this.deps.log?.(`stop ${target.request.movementId} reason=${reason}`);
    target.options.onStop?.(reason);
    this.handlers.get(target.request.source)?.(reason);
  }

  private isCurrentWindow(win: PetMotionWindow, windowGeneration: number): boolean {
    return Boolean(win && win === this.win && windowGeneration === this.generation && !win.isDestroyed());
  }

  private normalizeBounds(win: PetMotionWindow, requested: Rect): Rect | null {
    if (!requested || ![requested.x, requested.y].every(finite)) return null;
    const fixed = this.deps.getFixedSize();
    const width = fixed && finite(fixed.width) && fixed.width > 0 ? Math.round(fixed.width) : Math.round(requested.width);
    const height = fixed && finite(fixed.height) && fixed.height > 0 ? Math.round(fixed.height) : Math.round(requested.height);
    if (!(width > 0 && height > 0) || !finite(width) || !finite(height)) return null;
    let x = Math.round(requested.x);
    let y = Math.round(requested.y);
    const area = this.active?.request.crossDisplay === true
      ? null : this.deps.getWorkArea?.(win.getBounds()) ?? null;
    if (area && finite(area.x) && finite(area.y) && area.width > 0 && area.height > 0) {
      const minX = area.x + PET_EDGE_MARGIN;
      const maxX = area.x + area.width - width - PET_EDGE_MARGIN;
      const minY = area.y + PET_EDGE_MARGIN;
      const maxY = area.y + area.height - height - PET_EDGE_MARGIN;
      x = minX > maxX ? minX : Math.min(Math.max(x, minX), maxX);
      y = minY > maxY ? minY : Math.min(Math.max(y, minY), maxY);
    }
    return { x, y, width, height };
  }

  private applyWrite(win: PetMotionWindow, bounds: Rect, active: ActiveMotion): boolean {
    if (!this.isCurrentWindow(win, active.request.windowGeneration)) {
      this.rejectedWrites += 1;
      return false;
    }
    try {
      if (typeof win.setBounds === 'function') win.setBounds(bounds);
      else if (typeof win.setPosition === 'function') win.setPosition(bounds.x, bounds.y);
      else return false;
      this.writeCount += 1;
      this.lastWriteAt = this.now();
      return true;
    } catch (error) {
      this.writeErrors += 1;
      this.deps.log?.(`write-error ${String((error as Error)?.message ?? error)}`);
      this.stopAll('error');
      return false;
    }
  }

  private schedulePending(): void {
    if (this.pendingTimer !== null || !this.pending) return;
    const delay = Math.max(1, Math.ceil(this.minIntervalMs - (this.now() - this.lastWriteAt)));
    const setter = this.deps.setTimeout ?? setTimeout;
    this.pendingTimer = setter(() => {
      this.pendingTimer = null;
      const pending = this.pending;
      this.pending = null;
      const active = this.active;
      if (!pending || !active || this.pausedReason !== null) return;
      if (pending.movementId !== active.request.movementId ||
          pending.windowGeneration !== active.request.windowGeneration ||
          !this.isCurrentWindow(pending.win, pending.windowGeneration)) return;
      this.applyWrite(pending.win, pending.bounds, active);
    }, delay);
  }

  private flushPendingIfAllowed(): void {
    const active = this.active;
    if (!this.pending || !active) return;
    if (this.now() - this.lastWriteAt >= this.minIntervalMs &&
        this.isCurrentWindow(this.pending.win, this.pending.windowGeneration) &&
        this.pending.movementId === active.request.movementId) {
      this.applyWrite(this.pending.win, this.pending.bounds, active);
    }
  }

  private clearPending(): void {
    if (this.pendingTimer !== null) {
      const clearer = this.deps.clearTimeout ?? clearTimeout;
      clearer(this.pendingTimer);
      this.pendingTimer = null;
    }
    this.pending = null;
  }

  private now(): number {
    return this.deps.now?.() ?? Date.now();
  }
}
