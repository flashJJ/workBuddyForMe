/**
 * v7.9 Task 6：desktop 外部只读信号控制器（严格 session-bound）。
 * 仅 active approach 会话启动监控；停止/取消/替换/Pause/epoch 变更/窗口关闭/退出立即卸载，
 * 旧 token 的 hook/probe 迟到回调一律丢弃；同 reason 去重 + 最短发送间隔节流。
 * 仅发送白名单 `{type, sessionKey, reason}`；不保存/记录/发送原始光标坐标或键值。
 */
import type { DisplayGeometrySnapshot } from '@wbfm/shared/schemas';
import {
  parsePetApproachExternalSignal,
  PET_APPROACH_EXTERNAL_SIGNAL_CHANNEL,
  type PetApproachEvent,
  type PetApproachExternalInvalidationReason,
  type PetApproachExternalSignal,
} from '@wbfm/shared/pet';
import type { ApproachReobserveFn } from '../approach-reobserve';
import { createWin32LowLevelMouseHook } from './external-signals-hook';
import { createApproachExternalSignalMonitor } from './external-signals-monitor';
import {
  buildApproachExternalReobserveRequest,
  readActiveApproachExternalSession,
  sessionFingerprint,
} from './external-signals-session';
import {
  isApproachExternalReason,
  type ApproachExternalMonitorHandle,
  type ApproachExternalProbe,
  type ApproachExternalSession,
  type ApproachMouseHookFactory,
} from './types';

const DEFAULT_POLL_INTERVAL_MS = 1500;
const DEFAULT_POLL_MAX_INTERVAL_MS = 6000;
const DEFAULT_CONFIRM_COUNT = 2;
const DEFAULT_THROTTLE_MS = 250;

export interface ApproachExternalSignalsDeps {
  send: (signal: PetApproachExternalSignal) => void;
  isPointInsidePet: (x: number, y: number) => boolean;
  isPointInsideTarget: (x: number, y: number) => boolean;
  now?: () => number;
  getDisplayGeometry?: () => DisplayGeometrySnapshot | null;
  probe?: ApproachExternalProbe | null;
  reobserve?: ApproachReobserveFn | null;
  /** undefined=默认 win32 WH_MOUSE_LL；null=禁用钩子仅轮询；可注入假钩子单测。 */
  hookFactory?: ApproachMouseHookFactory | null;
  toDip?: (point: { x: number; y: number }) => { x: number; y: number };
  setTimeout?: typeof setTimeout;
  clearTimeout?: typeof clearTimeout;
  pollIntervalMs?: number;
  pollMaxIntervalMs?: number;
  confirmCount?: number;
  throttleMs?: number;
  /** 仅接收脱敏错误码（不含坐标/路径/窗口内容）。 */
  log?: (code: string) => void;
}

interface ActiveBinding {
  token: number;
  session: ApproachExternalSession;
  fingerprint: string;
  monitor: ApproachExternalMonitorHandle | null;
  emitted: Set<PetApproachExternalInvalidationReason>;
  lastEmitAt: number | null;
}

export class ApproachExternalSignalsController {
  private binding: ActiveBinding | null = null;
  private token = 0;
  private disposed = false;
  private reobserve: ApproachReobserveFn | null;
  private readonly now: () => number;
  private readonly setTimeoutFn: typeof setTimeout;
  private readonly clearTimeoutFn: typeof clearTimeout;
  private readonly pollIntervalMs: number;
  private readonly pollMaxIntervalMs: number;
  private readonly confirmCount: number;
  private readonly throttleMs: number;
  private readonly hookFactory: ApproachMouseHookFactory | null;
  private readonly logged = new Set<string>();

  constructor(private readonly deps: ApproachExternalSignalsDeps) {
    this.reobserve = deps.reobserve ?? null;
    this.now = deps.now ?? Date.now;
    this.setTimeoutFn = deps.setTimeout ?? setTimeout;
    this.clearTimeoutFn = deps.clearTimeout ?? clearTimeout;
    this.pollIntervalMs = Math.max(50, deps.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS);
    this.pollMaxIntervalMs = Math.max(
      this.pollIntervalMs,
      deps.pollMaxIntervalMs ?? DEFAULT_POLL_MAX_INTERVAL_MS,
    );
    this.confirmCount = Math.max(1, Math.floor(deps.confirmCount ?? DEFAULT_CONFIRM_COUNT));
    this.throttleMs = Math.max(0, deps.throttleMs ?? DEFAULT_THROTTLE_MS);
    if (deps.hookFactory !== undefined) {
      this.hookFactory = deps.hookFactory;
    } else {
      const toDip = deps.toDip;
      this.hookFactory = (handlers) => createWin32LowLevelMouseHook(handlers, {
        ...(toDip ? { toDip } : {}),
        onError: (code) => this.logOnce(code),
      });
    }
  }

  /** 用最新 approach 事件同步会话：active→绑定/复用监控；inactive/替换→卸载旧监控。 */
  sync(event: PetApproachEvent | null | undefined): void {
    if (this.disposed) return;
    let geometry: DisplayGeometrySnapshot | null = null;
    try {
      geometry = this.deps.getDisplayGeometry?.() ?? null;
    } catch {
      geometry = null;
    }
    const session = readActiveApproachExternalSession(event, geometry);
    if (!session) {
      this.stop();
      return;
    }
    const fingerprint = sessionFingerprint(session);
    if (this.binding && this.binding.session.sessionKey === session.sessionKey &&
        this.binding.fingerprint === fingerprint) {
      return;
    }
    this.startBinding(session, fingerprint);
  }

  /** 卸载当前监控（停止/取消/Pause/窗口关闭/换模型）。 */
  stop(): void {
    this.stopBinding();
  }

  /** 退出/销毁：卸载并拒绝后续 sync/setReobserve。 */
  dispose(): void {
    if (this.disposed) return;
    this.disposed = true;
    this.stopBinding();
  }

  setReobserve(reobserve: ApproachReobserveFn | null): void {
    if (this.disposed || this.reobserve === reobserve) return;
    this.reobserve = reobserve;
    const binding = this.binding;
    if (binding) this.startBinding(binding.session, binding.fingerprint);
  }

  currentSessionKey(): string | null {
    return this.binding?.session.sessionKey ?? null;
  }

  isActive(): boolean {
    return this.binding !== null && !this.disposed;
  }

  private createProbe(): ApproachExternalProbe | null {
    if (this.deps.probe) return this.deps.probe;
    const reobserve = this.reobserve;
    if (!reobserve) return null;
    return ({ session, now }) => reobserve(buildApproachExternalReobserveRequest(session, now));
  }

  private startBinding(session: ApproachExternalSession, fingerprint: string): void {
    this.stopBinding();
    const token = ++this.token;
    const binding: ActiveBinding = {
      token,
      session,
      fingerprint,
      monitor: null,
      emitted: new Set(),
      lastEmitAt: null,
    };
    this.binding = binding;
    const monitor = createApproachExternalSignalMonitor({
      session,
      hitTest: {
        isPointInsidePet: (x, y) => this.deps.isPointInsidePet(x, y),
        isPointInsideTarget: (x, y) => this.deps.isPointInsideTarget(x, y),
      },
      probe: this.createProbe(),
      hookFactory: this.hookFactory,
      now: this.now,
      setTimeout: this.setTimeoutFn,
      clearTimeout: this.clearTimeoutFn,
      pollIntervalMs: this.pollIntervalMs,
      pollMaxIntervalMs: this.pollMaxIntervalMs,
      confirmCount: this.confirmCount,
      onReason: (reason) => this.handleReason(token, reason),
      log: (code) => this.logOnce(code),
    });
    binding.monitor = monitor;
    monitor.start();
  }

  private stopBinding(): void {
    this.token += 1;
    const binding = this.binding;
    this.binding = null;
    if (binding?.monitor) {
      try { binding.monitor.stop(); } catch { /* 已停止 */ }
    }
  }

  private handleReason(token: number, reason: PetApproachExternalInvalidationReason): void {
    const binding = this.binding;
    if (this.disposed || !binding || binding.token !== token) return;
    if (!isApproachExternalReason(reason)) return;
    const signal = parsePetApproachExternalSignal({
      type: 'invalidation',
      sessionKey: binding.session.sessionKey,
      reason,
    });
    if (!signal) return;
    if (binding.emitted.has(signal.reason)) return;
    const now = this.now();
    if (binding.lastEmitAt !== null && now - binding.lastEmitAt < this.throttleMs) return;
    binding.emitted.add(signal.reason);
    binding.lastEmitAt = now;
    try {
      this.deps.send(signal);
    } catch {
      /* 窗口销毁/发送失败不影响会话清理 */
    }
  }

  private logOnce(code: string): void {
    if (this.logged.has(code)) return;
    this.logged.add(code);
    try {
      this.deps.log?.(code);
    } catch {
      /* 日志回调异常不影响降级 */
    }
  }
}

export interface ApproachExternalSignalSink {
  send(channel: string, ...args: unknown[]): void;
}

/** 主进程发送 helper：仅发送经严格校验的白名单信号；窗已销毁/发送失败静默忽略。 */
export function createApproachExternalSignalSender(
  getSink: () => ApproachExternalSignalSink | null | undefined,
): (signal: PetApproachExternalSignal) => void {
  return (signal) => {
    const parsed = parsePetApproachExternalSignal(signal);
    if (!parsed) return;
    let sink: ApproachExternalSignalSink | null | undefined;
    try {
      sink = getSink();
    } catch {
      return;
    }
    if (!sink || typeof sink.send !== 'function') return;
    try {
      sink.send(PET_APPROACH_EXTERNAL_SIGNAL_CHANNEL, parsed);
    } catch {
      /* 目标窗口已销毁等：忽略 */
    }
  };
}
