/**
 * v7.9 Task 6：单一 approach 会话的外部只读信号监控器。
 * - 仅由 controller 在 active session 期间 start，stop 后迟到 hook/probe 回调全部丢弃；
 * - 低层鼠标/滚轮钩子只做即时命中判断；点击桌宠/提示外部→user-clicked-elsewhere；
 *   滚轮命中目标区域→经只读 probe 复核，失配/消失→scroll-gone（窗口关闭/遮挡按明确证据）；
 * - 只读轮询可注入 probe，连续确认后上报，探针异常只降级退避、不误判、不发信号；
 * - 不写日志坐标、不调用输入写 API、不阻断事件。
 */
import type { PetApproachExternalInvalidationReason } from '@wbfm/shared/pet';
import {
  classifyPollObservation,
  classifyWheelObservation,
  type ApproachExternalObservationOutcome,
} from './external-signals-classify';
import {
  type ApproachExternalHitTest,
  type ApproachExternalMonitorHandle,
  type ApproachExternalProbe,
  type ApproachExternalSession,
  type ApproachMouseHookEvent,
  type ApproachMouseHookFactory,
} from './types';

export interface ApproachExternalMonitorDeps {
  session: ApproachExternalSession;
  hitTest: ApproachExternalHitTest;
  probe: ApproachExternalProbe | null;
  hookFactory: ApproachMouseHookFactory | null;
  now: () => number;
  setTimeout: typeof setTimeout;
  clearTimeout: typeof clearTimeout;
  pollIntervalMs: number;
  pollMaxIntervalMs: number;
  confirmCount: number;
  onReason: (reason: PetApproachExternalInvalidationReason) => void;
  log?: (code: string) => void;
}

export class ApproachExternalSignalMonitor implements ApproachExternalMonitorHandle {
  private active = false;
  private hook: ApproachExternalMonitorHandle | null = null;
  private pollTimer: ReturnType<typeof setTimeout> | null = null;
  private pollInFlight = false;
  private pollErrors = 0;
  private candidateReason: PetApproachExternalInvalidationReason | null = null;
  private candidateCount = 0;
  private wheelInFlight = false;
  private wheelPending = false;

  constructor(private readonly deps: ApproachExternalMonitorDeps) {}

  start(): void {
    if (this.active) return;
    this.active = true;
    this.startHook();
    this.schedulePoll(this.deps.pollIntervalMs);
  }

  stop(): void {
    if (!this.active && this.hook === null && this.pollTimer === null) return;
    this.active = false;
    if (this.pollTimer !== null) {
      try { this.deps.clearTimeout(this.pollTimer); } catch { /* 定时器已释放 */ }
      this.pollTimer = null;
    }
    const hook = this.hook;
    this.hook = null;
    if (hook) {
      try { hook.stop(); } catch { /* 钩子已卸载 */ }
    }
    this.pollInFlight = false;
    this.wheelInFlight = false;
    this.wheelPending = false;
    this.candidateReason = null;
    this.candidateCount = 0;
  }

  private startHook(): void {
    const factory = this.deps.hookFactory;
    if (!factory) return;
    try {
      const hook = factory({ onEvent: (event) => this.handleHookEvent(event) });
      if (hook) this.hook = hook;
    } catch {
      this.deps.log?.('hook-unavailable');
    }
  }

  private handleHookEvent(event: ApproachMouseHookEvent): void {
    if (!this.active || !event || typeof event !== 'object') return;
    const { kind, x, y } = event;
    if (typeof x !== 'number' || !Number.isFinite(x) ||
        typeof y !== 'number' || !Number.isFinite(y)) return;
    if (kind === 'click') {
      const insidePet = this.safeHit(this.deps.hitTest.isPointInsidePet, x, y);
      if (insidePet === false) this.deps.onReason('user-clicked-elsewhere');
      return;
    }
    if (kind !== 'wheel') return;
    const insideTarget = this.safeHit(this.deps.hitTest.isPointInsideTarget, x, y);
    if (insideTarget === true) this.requestWheelRecheck();
  }

  private safeHit(fn: (x: number, y: number) => boolean, x: number, y: number): boolean | null {
    try {
      return fn(x, y) === true;
    } catch {
      this.deps.log?.('hit-test-error');
      return null;
    }
  }

  private requestWheelRecheck(): void {
    const probe = this.deps.probe;
    if (!this.active || !probe) return;
    if (this.wheelInFlight) {
      this.wheelPending = true;
      return;
    }
    this.wheelInFlight = true;
    let result: Promise<unknown>;
    try {
      result = Promise.resolve(probe({ session: this.deps.session, now: this.deps.now() }));
    } catch {
      this.finishWheelCheck(null, true);
      return;
    }
    void result.then(
      (observation) => this.finishWheelCheck(observation, false),
      () => this.finishWheelCheck(null, true),
    );
  }

  private finishWheelCheck(observation: unknown, failed: boolean): void {
    if (failed) this.deps.log?.('probe-error');
    if (this.active && !failed) {
      const reason = classifyWheelObservation({
        observation,
        target: this.deps.session.target,
        displayGeometry: this.deps.session.displayGeometry,
        now: this.deps.now(),
      });
      if (reason) this.deps.onReason(reason);
    }
    this.wheelInFlight = false;
    if (!this.active) {
      this.wheelPending = false;
      return;
    }
    if (this.wheelPending) {
      this.wheelPending = false;
      this.requestWheelRecheck();
    }
  }

  private schedulePoll(delay: number): void {
    if (!this.active || !this.deps.probe || this.pollTimer !== null) return;
    try {
      this.pollTimer = this.deps.setTimeout(() => {
        this.pollTimer = null;
        this.runPoll();
      }, delay);
    } catch {
      this.deps.log?.('poll-schedule-failed');
    }
  }

  private runPoll(): void {
    const probe = this.deps.probe;
    if (!this.active || !probe || this.pollInFlight) return;
    this.pollInFlight = true;
    let result: Promise<unknown>;
    try {
      result = Promise.resolve(probe({ session: this.deps.session, now: this.deps.now() }));
    } catch {
      this.finishPoll(null, true);
      return;
    }
    void result.then(
      (observation) => this.finishPoll(observation, false),
      () => this.finishPoll(null, true),
    );
  }

  private finishPoll(observation: unknown, failed: boolean): void {
    this.pollInFlight = false;
    if (!this.active) return;
    let nextDelay = this.deps.pollIntervalMs;
    if (failed) {
      this.pollErrors += 1;
      if (this.pollErrors === 1) this.deps.log?.('probe-error');
      const backoff = 2 ** Math.min(this.pollErrors, 3);
      nextDelay = Math.min(this.deps.pollIntervalMs * backoff, this.deps.pollMaxIntervalMs);
    } else {
      this.pollErrors = 0;
      this.applyPollOutcome(classifyPollObservation(observation));
    }
    this.schedulePoll(nextDelay);
  }

  private applyPollOutcome(outcome: ApproachExternalObservationOutcome): void {
    if (outcome.kind !== 'reason') {
      this.candidateReason = null;
      this.candidateCount = 0;
      return;
    }
    if (this.candidateReason === outcome.reason) this.candidateCount += 1;
    else {
      this.candidateReason = outcome.reason;
      this.candidateCount = 1;
    }
    if (this.candidateCount < Math.max(1, this.deps.confirmCount)) return;
    const reason = outcome.reason;
    this.candidateReason = null;
    this.candidateCount = 0;
    this.deps.onReason(reason);
  }
}

/** 工厂：仅创建未启动实例，由 controller 在会话切换时启动并按 token 丢弃迟到结果。 */
export function createApproachExternalSignalMonitor(
  deps: ApproachExternalMonitorDeps,
): ApproachExternalSignalMonitor {
  return new ApproachExternalSignalMonitor(deps);
}
