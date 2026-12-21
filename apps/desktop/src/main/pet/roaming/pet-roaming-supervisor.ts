/** v7.8 Task 6：桌宠漫游主管（默认关闭、暂停矩阵、恢复宽限、抢占后重排队；全部依赖注入可单测）。 */
import {
  DEFAULT_PET_ROAMING_CONFIG,
  PET_ROAMING_RESUME_GRACE_MS,
  createPetRoamingResumeGateState,
  evaluatePetRoamingPause,
  remainingPetRoamingGraceMs,
  sanitizePetRoamingConfig,
  stepPetRoamingResumeGate,
  type PetRoamingConfig,
  type PetRoamingPauseReason,
  type PetRoamingResumeGateState,
} from '@wbfm/shared/pet';
import type { PetRoamingExternalSignal } from './pet-roaming-signals';
import { PetRoamingPacing } from './pet-roaming-pacing';
import {
  ROAM_ACTIVE_STATES, ROAM_PAUSABLE_STATES, ROAM_RETURNABLE_STATES,
  type PetRoamingSupervisorDeps, type PetRoamingSupervisorSnapshot,
} from './pet-roaming-contracts';

export * from './pet-roaming-contracts';

export class PetRoamingSupervisor {
  private config: PetRoamingConfig = { ...DEFAULT_PET_ROAMING_CONFIG };
  private pausedByUser = false;
  /** 渲染层报告步态因行为/脚本/手势/坐姿等让位：暂停窗移，待让位解除并宽限后恢复 */
  private rendererBlocked = false;
  private rendererReady = true;
  /** 用户/窗口刚就绪，尚未成功启动过一次漫游 */
  private armed = false;
  private gate: PetRoamingResumeGateState = createPetRoamingResumeGateState();
  private detachSignals: (() => void) | null = null;
  private timer: ReturnType<typeof setTimeout> | null = null;
  private disposed = false;
  private syncing = false;
  private pendingSync: string | null = null;
  private readonly graceMs: number;
  private readonly pacing: PetRoamingPacing;

  constructor(private readonly deps: PetRoamingSupervisorDeps) {
    this.graceMs = Math.max(0, deps.graceMs ?? PET_ROAMING_RESUME_GRACE_MS);
    this.pacing = new PetRoamingPacing(() => this.now());
  }

  getConfig(): PetRoamingConfig { return { ...this.config }; }

  /** pet 窗口上报 voice settings 漫游字段；非法载荷忽略，重复广播幂等 */
  reportConfig(raw: unknown): boolean {
    if (this.disposed) return false;
    const next = sanitizePetRoamingConfig(raw);
    if (!next) return false;
    const prev = this.config;
    const changed = next.enabled !== prev.enabled || next.scope !== prev.scope ||
      next.pausePolicy !== prev.pausePolicy;
    this.config = next;
    if (!next.enabled) { this.pausedByUser = false; this.armed = false; this.resetGate(); this.pacing.reset(); }
    else if (!prev.enabled) { this.pausedByUser = false; this.resetGate(); this.armed = true; this.pacing.reset(); }
    if (changed) this.sync('config');
    return true;
  }

  onWindowAttached(): void {
    if (this.disposed) return;
    this.clearTimer(); this.resetGate(); this.pacing.reset(); this.pausedByUser = false;
    this.rendererBlocked = false; this.rendererReady = false; this.armed = this.config.enabled;
    this.sync('window-attached');
  }

  onWindowClosed(): void {
    if (this.disposed) return;
    this.detach(); this.clearTimer(); this.resetGate(); this.pacing.reset();
    this.rendererBlocked = false; this.rendererReady = false; this.armed = this.config.enabled;
    if (ROAM_ACTIVE_STATES.has(this.deps.host.getRoamState())) this.deps.host.stopRoam('window-closed');
  }

  sync(trigger = 'sync'): void {
    if (this.disposed) return;
    if (this.syncing) {
      this.pendingSync = trigger;
      return;
    }
    this.syncing = true;
    try {
      this.runSync();
    } finally {
      this.syncing = false;
      const again = this.pendingSync;
      this.pendingSync = null;
      if (again !== null && !this.disposed) this.sync(again);
    }
  }

  private runSync(): void {
    const open = this.deps.host.isOpen();
    if (!this.config.enabled || !open) {
      this.detach();
      this.clearTimer();
      this.resetGate();
      if (!open && this.config.enabled) {
        this.armed = true;
        return;
      }
      if (ROAM_ACTIVE_STATES.has(this.deps.host.getRoamState()) && !(this.deps.host.isApproachMovementActive?.() ?? false)) {
        this.deps.host.stopRoam(this.config.enabled ? 'window-closed' : 'disabled');
      }
      return;
    }
    this.attach();
    const state = this.deps.host.getRoamState();
    if (!this.rendererReady) { // 加载未完成：不启动，正在走则暂停；就绪后直接启动/恢复
      this.clearTimer(); this.resetGate();
      this.armed = this.config.enabled && !this.pausedByUser;
      if (ROAM_PAUSABLE_STATES.has(state)) this.deps.host.pauseRoam('busy');
      return;
    }
    const decision = evaluatePetRoamingPause(this.deps.signals.read(), this.config.pausePolicy);
    const holdMs = this.pacing.holdRemainingMs;
    if (this.pausedByUser || this.rendererBlocked || decision.paused || holdMs > 0) {
      const reasons: PetRoamingPauseReason[] = [...decision.reasons];
      if (this.rendererBlocked || holdMs > 0) reasons.push('busy');
      this.gate = stepPetRoamingResumeGate(this.gate, { paused: true, reasons }, this.now(), this.graceMs).state;
      this.clearTimer();
      // “回到原位”的安全归位途中不打断；到达后 idle 且保持手动暂停
      if (ROAM_PAUSABLE_STATES.has(state)) this.deps.host.pauseRoam(reasons[0] ?? 'manual');
      if (holdMs > 0) this.scheduleGrace(holdMs);
      return;
    }
    if (state === 'moving' || state === 'dwelling' || state === 'returning') {
      this.resetGate(); this.clearTimer(); this.pacing.clearRest(); return;
    }
    if (this.gate.blocked) {
      const step = stepPetRoamingResumeGate(this.gate, decision, this.now(), this.graceMs);
      this.gate = step.state;
      if (!step.shouldResume) { this.scheduleGrace(); return; }
    }
    if (state === 'paused') {
      if (this.deps.host.resumeRoam()) { this.armed = false; this.resetGate(); }
      return;
    }
    // 自然结束 / 被拖拽、抛掷、菜单等抢占停止后重新排队，经宽限冷却再启动（用户暂停/归位/急停不进入）。
    if ((state === 'stopped' || state === 'idle') && !this.armed) {
      const restMs = this.pacing.restRemainingFor(state, this.deps.host.getRoamStopReason?.() ?? null);
      if (restMs > 0) { this.scheduleGrace(restMs); return; }
      this.armed = true;
      this.gate = { blocked: true, pendingSince: this.now(), reasons: [] };
      this.scheduleGrace();
      return;
    }
    if (this.armed && (this.deps.host.canStartRoam?.() ?? true) && this.deps.host.startRoam()) {
      this.armed = false; this.resetGate(); this.pacing.clearRest();
    } else if (this.armed) {
      // 拖拽/抛掷/仲裁仍占用导致启动失败：保留 armed 并稍后重试，避免“只走一轮”
      this.gate = { blocked: true, pendingSince: this.now(), reasons: [] }; this.scheduleGrace();
    }
  }

  /** v7.12：交互网关征询通过后请求“现在去散步”；清除手动暂停并重新评估 */
  requestStartNow(): boolean {
    if (this.disposed || !this.config.enabled || !this.deps.host.isOpen()) return false;
    this.pausedByUser = false; this.armed = true; this.pacing.reset(); this.resetGate(); this.sync('user-request'); return true;
  }

  /** v7.13：点击/征询期间暂缓窗移；durationMs <= 0 提前解除 */
  setInteractionHold(durationMs: number): void {
    if (!this.disposed) { this.pacing.holdFor(durationMs); this.clearTimer(); this.sync('interaction-hold'); }
  }

  /** 托盘“暂停漫步”切换：手动暂停优先；系统阻塞期间点击保持暂停 */
  toggleRoamPause(): boolean {
    if (this.disposed || !this.config.enabled || !this.deps.host.isOpen()) return false;
    if (this.pausedByUser) {
      this.pausedByUser = false; this.pacing.reset();
      if (this.deps.host.getRoamState() !== 'paused') this.armed = true;
      this.sync('tray-resume');
      return true;
    }
    this.pausedByUser = true;
    this.armed = false;
    this.sync('tray-pause');
    return true;
  }

  /** 设置页/托盘“停止并回到默认位置”：安全归位并保持暂停，不自动重启 */
  returnHome(): boolean {
    if (this.disposed || !this.config.enabled || !this.deps.host.isOpen()) return false;
    this.pausedByUser = true;
    this.armed = false;
    this.clearTimer();
    this.gate = { blocked: true, pendingSince: null, reasons: ['manual'] };
    const state = this.deps.host.getRoamState();
    if (ROAM_RETURNABLE_STATES.has(state)) return this.deps.host.returnRoamHome();
    return false;
  }

  /** 全局急停：立即停止漫步与进行中的表演，保持手动暂停 */
  emergencyStop(): void {
    this.pausedByUser = true;
    this.armed = false;
    this.pacing.reset();
    this.clearTimer();
    this.gate = { blocked: true, pendingSince: null, reasons: ['manual'] };
    try { this.deps.host.cancelDirective?.(); } catch { /* 取消失败不影响停止移动 */ }
    if (ROAM_ACTIVE_STATES.has(this.deps.host.getRoamState())) this.deps.host.stopRoam('emergency');
  }

  setExternalSignal(name: PetRoamingExternalSignal, active: boolean): void {
    this.deps.signals.setExternalSignal(name, active);
  }

  /** 渲染层上报步态让位状态（去重；状态变化才同步主管） */
  setRendererBlocked(blocked: boolean): void {
    if (this.disposed || this.rendererBlocked === blocked) return;
    this.rendererBlocked = blocked;
    this.sync('renderer-block');
  }

  /** 渲染层/模型加载完成状态（去重；加载完成前不启动/暂停窗移） */
  setRendererReady(ready: boolean): void {
    if (this.disposed || this.rendererReady === ready) return;
    this.rendererReady = ready; this.sync('renderer-ready');
  }

  isAvailable(): boolean {
    return !this.disposed && this.config.enabled && this.deps.host.isOpen();
  }

  isPaused(): boolean {
    if (!this.config.enabled) return false;
    const state = this.deps.host.getRoamState();
    return this.pausedByUser || this.rendererBlocked || state === 'paused' || this.gate.blocked;
  }

  canReturnHome(): boolean {
    return this.config.enabled && ROAM_RETURNABLE_STATES.has(this.deps.host.getRoamState());
  }

  getSnapshot(): PetRoamingSupervisorSnapshot {
    const state = this.deps.host.getRoamState();
    const decision = this.config.enabled && this.deps.host.isOpen()
      ? evaluatePetRoamingPause(this.deps.signals.read(), this.config.pausePolicy)
      : { paused: false, reasons: [] as PetRoamingPauseReason[] };
    const reasons: PetRoamingPauseReason[] = [];
    if (this.pausedByUser) reasons.push('manual');
    for (const reason of decision.reasons) if (!reasons.includes(reason)) reasons.push(reason);
    if (this.rendererBlocked && !reasons.includes('busy')) reasons.push('busy');
    return {
      config: this.getConfig(),
      available: this.isAvailable(),
      paused: this.isPaused(),
      pausedByUser: this.pausedByUser,
      reasons,
      state,
      canReturnHome: this.canReturnHome(),
    };
  }

  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.detach(); this.clearTimer(); this.resetGate();
    try { this.deps.signals.dispose(); } catch { /* ignore */ }
  }

  private attach(): void {
    if (this.detachSignals) return;
    // 先刷新一次快照再订阅，避免订阅回调重入当前 sync
    this.deps.signals.refresh();
    this.detachSignals = this.deps.signals.subscribe(() => this.sync('signal'));
  }

  private detach(): void { this.detachSignals?.(); this.detachSignals = null; }

  private scheduleGrace(delayMs?: number): void {
    if (this.timer !== null) return;
    const remaining = delayMs ?? remainingPetRoamingGraceMs(this.gate, this.now(), this.graceMs);
    const delay = Math.max(1, remaining);
    const setter = this.deps.setTimeout ?? setTimeout;
    this.timer = setter(() => { this.timer = null; this.sync('grace'); }, delay);
    this.deps.log?.(`grace scheduled in ${delay}ms`);
  }

  private clearTimer(): void {
    if (this.timer === null) return;
    const clearer = this.deps.clearTimeout ?? clearTimeout;
    clearer(this.timer);
    this.timer = null;
  }

  private resetGate(): void { this.gate = createPetRoamingResumeGateState(); }
  private now(): number { return this.deps.now?.() ?? Date.now(); }
}
