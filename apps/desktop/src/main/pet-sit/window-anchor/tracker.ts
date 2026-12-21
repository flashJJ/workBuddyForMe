/**
 * v7.11 Task 2：窗口边缘锚点状态机与生命周期跟随。
 * - 缓存 HWND + 每 50ms 仅按需读矩形；身份/状态低频复核（默认 500ms）；
 * - 绝不每 tick 全量枚举窗口；不可确认身份/合法落点/顶部空间时立即安全脱离；
 * - 读失败有界重试（预算 maxRetries）；写失败/实际位置持续落后在冻结时限内脱离；
 * - 每次异步定时回调绑定 anchorGeneration，旧回调/旧窗口代际不可写入或清理新锚点。
 */
import { ANCHOR_BUDGET_PROPOSAL, type AnchorBudgetProposal, type DipRect } from '../window-anchor-types';
import type { AnchorCandidate } from '../window-anchor-geometry';
import { boundsLag } from './identity';
import {
  buildAnchorSnapshot,
  createAnchorRecord,
  diagnoseTickFailure, evaluateLag, isNearAnchorTarget, prepareAnchorAttach,
  recheckAnchorObservation,
  resolveTickTarget, safeWindowBounds as safeBounds, sameAnchorTarget, validateResumeObservation,
} from './tracker-helpers';
import type {
  WindowAnchorAttachInput,
  WindowAnchorDetachReason,
  WindowAnchorRecord,
  WindowAnchorSnapshot,
  WindowAnchorStatus,
  WindowAnchorTrackWindow,
  WindowAnchorTrackerDeps,
} from './contracts';
const DEFAULT_IDENTITY_RECHECK_MS = 500;
const HEARTBEAT_MS = 500;
export class WindowAnchorTracker {
  private readonly budget: AnchorBudgetProposal;
  private readonly followIntervalMs: number;
  private readonly identityRecheckMs: number;
  private status: WindowAnchorStatus = 'idle';
  private reason: WindowAnchorDetachReason | null = null;
  private anchorCounter = 0; private anchor: WindowAnchorRecord | null = null;
  private candidate: AnchorCandidate | null = null; private win: WindowAnchorTrackWindow | null = null;
  private timer: ReturnType<typeof setInterval> | null = null; private motionId: string | null = null;
  private retries = 0; private nextIdentityCheckAt = 0; private monitorVersion = 1;
  private currentMonitorKey = ''; private settledEmitted = false; private identityVerified = false;
  private nextHeartbeatAt = 0;
  private unsettledSince: number | null = null; private lagSince: number | null = null;
  private lastBounds: DipRect | null = null; private lastTarget: DipRect | null = null;
  private lastPetGeneration: number | null = null; private lastWrittenTarget: DipRect | null = null;
  constructor(private readonly deps: WindowAnchorTrackerDeps) {
    this.budget = deps.budget ?? ANCHOR_BUDGET_PROPOSAL;
    this.followIntervalMs = Math.max(1, deps.followIntervalMs ?? this.budget.followIntervalMs);
    this.identityRecheckMs = Math.max(
      this.followIntervalMs,
      deps.identityRecheckMs ?? DEFAULT_IDENTITY_RECHECK_MS,
    );
  }
  attach(input: WindowAnchorAttachInput): boolean {
    if (!input?.win || input.win.isDestroyed()) return this.failAttach('window-closed');
    if (this.anchor) this.detach('replaced');
    const size = this.deps.getFixedSize();
    const prepared = prepareAnchorAttach(
      {
        hwnd: input.hwnd,
        ...(input.edge ? { edge: input.edge } : {}),
        ...(input.preferredOffsetDip ? { preferredOffsetDip: input.preferredOffsetDip } : {}),
      },
      {
        ownPid: this.ownPid(),
        size: { width: size.width, height: size.height },
        budget: this.budget,
        monitorVersion: this.monitorVersion,
        probeWindow: this.deps.probeWindow,
        resolveMonitor: this.deps.resolveMonitor,
        ...(this.deps.exclusionZonesDip ? { exclusionZonesDip: this.deps.exclusionZonesDip } : {}),
      },
    );
    if (!prepared.ok) return this.failAttach(prepared.reason);
    let motionId: string | null = null;
    if (this.deps.beginMotion) {
      motionId = this.deps.beginMotion(input.win);
      if (!motionId) return this.failAttach('motion-denied');
    }
    this.anchorCounter += 1;
    const generation = this.anchorCounter;
    const petWindowGeneration =
      input.petWindowGeneration ?? this.deps.getPetWindowGeneration?.() ?? 0;
    this.anchor = createAnchorRecord({
      anchorGeneration: generation,
      petWindowGeneration,
      hwnd: input.hwnd,
      identity: prepared.identity,
      candidate: prepared.candidate,
      size: { width: size.width, height: size.height },
      attachedAt: this.now(),
    });
    this.candidate = prepared.candidate;
    this.win = input.win;
    this.motionId = motionId;
    this.retries = 0;
    this.settledEmitted = false;
    this.unsettledSince = null;
    this.lagSince = null;
    this.identityVerified = true;
    this.currentMonitorKey = prepared.monitorKey;
    this.nextIdentityCheckAt = this.now() + this.identityRecheckMs;
    this.lastBounds = safeBounds(input.win);
    this.lastTarget = { ...prepared.candidate.petRectDip }; this.lastWrittenTarget = null;
    this.lastPetGeneration = petWindowGeneration;
    if (this.shouldPause()) { // 暂停矩阵命中：保留锚点但不写窗，条件解除后再恢复。
      this.status = 'paused'; this.reason = 'paused';
      this.deps.log?.(`anchor attach paused edge=${prepared.candidate.edge} gen=${generation}`);
      this.emitState(); return true;
    }
    this.status = 'attached';
    this.reason = null;
    this.deps.log?.(`anchor attach edge=${prepared.candidate.edge} gen=${generation}`);
    this.emitState();
    this.nextHeartbeatAt = this.now() + HEARTBEAT_MS;
    this.startTimer(generation);
    // 复用旧坐边控制器语义：吸附后立即对齐一次，之后按 50ms 跟随。
    this.tick(generation);
    return this.status === 'attached' || this.status === 'paused';
  }
  pause(reason: WindowAnchorDetachReason = 'paused'): boolean {
    if (this.status !== 'attached' || !this.anchor) return false;
    this.clearTimer();
    this.status = 'paused';
    this.reason = reason;
    this.emitState();
    return true;
  }
  resume(): boolean {
    if (this.status !== 'paused' || !this.anchor) return false;
    if (this.shouldPause()) return false;
    const anchor = this.anchor;
    const check = validateResumeObservation(
      this.deps.probeWindow(anchor.hwnd), anchor.identity, this.ownPid(), this.deps.resolveMonitor,
    );
    if (!check.ok) return this.detachAndFalse(check.reason);
    this.currentMonitorKey = check.monitorKey;
    this.nextIdentityCheckAt = this.now() + this.identityRecheckMs;
    this.retries = 0; this.unsettledSince = null; this.lagSince = null; this.lastWrittenTarget = null;
    this.status = 'attached'; this.reason = null;
    this.emitState();
    this.nextHeartbeatAt = this.now() + HEARTBEAT_MS;
    this.startTimer(anchor.anchorGeneration);
    return true;
  }
  stop(): void {
    if (!this.anchor && this.status !== 'paused') return;
    this.detach('stopped');
  }
  isAttached(): boolean { return this.status === 'attached' && this.anchor !== null; }
  isActive(): boolean { return this.anchor !== null && (this.status === 'attached' || this.status === 'paused'); }
  isPaused(): boolean { return this.status === 'paused' && this.anchor !== null; }
  getSnapshot(): WindowAnchorSnapshot {
    return buildAnchorSnapshot({
      status: this.status, reason: this.reason, anchor: this.anchor, anchorCounter: this.anchorCounter,
      lastPetGeneration: this.lastPetGeneration, movementId: this.motionId, retries: this.retries,
      identityVerified: this.identityVerified, lastBounds: this.lastBounds, lastTarget: this.lastTarget,
    });
  }
  private tick(generation: number): void {
    const anchor = this.anchor;
    if (!anchor || anchor.anchorGeneration !== generation || this.status !== 'attached') return;
    if (!this.win || this.win.isDestroyed()) return this.detach('window-closed');
    const petGen = this.deps.getPetWindowGeneration?.();
    if (petGen !== undefined && petGen !== anchor.petWindowGeneration) {
      return this.detach('window-generation-change');
    }
    const now = this.now();
    if (now >= this.nextIdentityCheckAt) {
      this.nextIdentityCheckAt = now + this.identityRecheckMs;
      if (this.shouldPause()) { this.pause('paused'); return; }
      const obs = this.deps.probeWindow(anchor.hwnd);
      if (!obs) return this.failRead(generation, 'window-invalid');
      const check = recheckAnchorObservation(obs, anchor.identity, this.ownPid());
      if (!check.ok) return this.detach(check.reason);
      this.identityVerified = true;
    }
    const rect = this.deps.readRect
      ? this.deps.readRect(anchor.hwnd)
      : this.deps.probeWindow(anchor.hwnd)?.rectDip ?? null;
    if (!rect) return this.failRead(generation, 'read-failed');
    this.retries = 0;
    const monitor = this.deps.resolveMonitor(rect);
    if (!monitor) return this.detach('monitor-changed');
    const base = this.candidate;
    if (!base) return this.detach('no-legal-bounds');
    const fixed = this.deps.getFixedSize();
    const next = resolveTickTarget({
      candidate: base,
      rect,
      monitor,
      currentMonitorKey: this.currentMonitorKey,
      monitorVersion: this.monitorVersion,
      fixedSize: { width: fixed.width, height: fixed.height },
      budget: this.budget,
      ...(this.deps.exclusionZonesDip ? { exclusionZonesDip: this.deps.exclusionZonesDip } : {}),
    });
    if (!next.ok) return this.detach(diagnoseTickFailure(this.deps.probeWindow(anchor.hwnd), anchor.identity, this.ownPid(), next.reason));
    this.monitorVersion = next.nextMonitorVersion;
    this.currentMonitorKey = next.nextMonitorKey;
    anchor.coordinateVersion = { ...next.coordinateVersion }; anchor.petSize = { width: fixed.width, height: fixed.height };
    const sameTarget = sameAnchorTarget(this.lastWrittenTarget, next.target);
    let actual = safeBounds(this.win);
    if (!sameTarget || !isNearAnchorTarget(actual, next.target)) { // 目标未变且实际已在位时跳过冗余写入
      if (!this.writeBounds(next.target)) return this.detach('write-failed');
      this.lastWrittenTarget = { ...next.target }; actual = safeBounds(this.win);
    }
    this.lastBounds = actual; this.lastTarget = { ...next.target };
    if (!actual) return this.detach('window-closed');
    this.trackLag(actual, next.target, now);
    if (this.status === 'attached' && now >= this.nextHeartbeatAt) {
      this.nextHeartbeatAt = now + HEARTBEAT_MS; this.emitState(); // 供渲染层 1.5s stale 守卫续期
    }
  }
  private trackLag(actual: DipRect, target: DipRect, now: number): void {
    const next = evaluateLag(
      boundsLag(actual, target),
      { unsettledSince: this.unsettledSince, lagSince: this.lagSince },
      this.budget,
      now,
    );
    this.unsettledSince = next.state.unsettledSince;
    this.lagSince = next.state.lagSince;
    if (next.detach) return this.detach(next.detach);
    if (next.settled && !this.settledEmitted) {
      this.settledEmitted = true; this.deps.onSettle?.(this.win!); this.emitState();
    }
  }
  private failRead(generation: number, reason: WindowAnchorDetachReason): void {
    if (!this.anchor || this.anchor.anchorGeneration !== generation) return;
    this.retries += 1;
    if (this.retries > this.budget.maxRetries) {
      this.detach(reason);
      return;
    }
    this.emitState();
  }
  private writeBounds(bounds: DipRect): boolean {
    const win = this.win;
    if (!win || win.isDestroyed()) return false;
    try {
      if (this.deps.applyBounds && this.motionId) {
        return this.deps.applyBounds(win, this.motionId, bounds);
      }
      if (win.setBounds) win.setBounds(bounds);
      else if (win.setPosition) win.setPosition(bounds.x, bounds.y);
      else return false;
      return true;
    } catch {
      return false;
    }
  }
  private startTimer(generation: number): void {
    this.clearTimer();
    const setter = this.deps.setInterval ?? setInterval;
    this.timer = setter(() => this.tick(generation), this.followIntervalMs);
  }
  private clearTimer(): void {
    if (this.timer === null) return;
    const clearer = this.deps.clearInterval ?? clearInterval;
    clearer(this.timer);
    this.timer = null;
  }
  private detach(reason: WindowAnchorDetachReason): void {
    if (this.status === 'idle' || this.status === 'detached') return;
    const win = this.win;
    this.clearTimer();
    const motionId = this.motionId;
    this.motionId = null;
    if (motionId) this.deps.endMotion?.(motionId);
    if (win && !win.isDestroyed()) this.lastBounds = safeBounds(win) ?? this.lastBounds;
    this.lastPetGeneration = this.anchor?.petWindowGeneration ?? this.lastPetGeneration;
    this.anchor = null;
    this.candidate = null; this.lastWrittenTarget = null;
    this.win = null;
    this.retries = 0;
    this.unsettledSince = null;
    this.lagSince = null;
    this.identityVerified = false;
    this.status = 'detached';
    this.reason = reason;
    this.deps.log?.(`anchor detach reason=${reason}`);
    this.emitState();
  }
  private detachAndFalse(reason: WindowAnchorDetachReason): false { this.detach(reason); return false; }
  private failAttach(reason: WindowAnchorDetachReason): false {
    this.status = 'detached'; this.reason = reason; this.identityVerified = false;
    this.emitState();
    return false;
  }
  private emitState(): void {
    try { this.deps.onStateChange?.(this.getSnapshot()); } catch { /* 诊断回调失败不影响锚点状态机 */ }
  }
  /** 暂停判定失败按保守策略暂停，避免在未知环境下继续移动。 */
  private shouldPause(): boolean { try { return this.deps.shouldPause?.() === true; } catch { return true; } }
  private ownPid(): number { return this.deps.getOwnPid?.() ?? process.pid; }
  private now(): number { return this.deps.now?.() ?? Date.now(); }
}