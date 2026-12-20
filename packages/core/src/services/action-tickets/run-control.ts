/**
 * v7.10 Task 5：桌面动作运行控制代际（runGeneration / stopEpoch / stopped）。
 * - 单任务停止、/api/tasks/stop-all、关窗与桌面本地急停都推进同一 run 的 stopEpoch；
 * - 在线 redeem 复核用它判定“run 是否仍活跃且 stopEpoch 未变”；
 * - 旧 finally/release 只按自身 runId+runGeneration 清理，不触碰新代际；
 * - 纯内存、同步 CAS（单线程无 await 区间），不落盘。
 */
import { TASK_CANCEL_SOURCES, type TaskCancelSource } from '@wbfm/shared/schemas';

export type RunControlTicketCheck =
  | { ok: true }
  | {
      ok: false;
      reasonCode: 'RUN_CANCELLED' | 'RUN_NOT_REGISTERED' | 'STOP_EPOCH_CHANGED' | 'GENERATION_MISMATCH';
    };

export interface DesktopRunControlState {
  runId: string;
  runGeneration: number;
  stopEpoch: number;
  stopped: boolean;
}

export interface DesktopRunControlTicketInput {
  runId: string;
  runGeneration: number;
  stopEpoch: number;
}

export interface DesktopRunControlRegistryOptions {
  /** 墓碑上限（防止长期运行内存无界增长；仅淘汰已 stopped 的最旧记录） */
  maxStates?: number;
}

/** v7.10 Task 5：运行停止时的中止回调（chat/flow/subagent 注册；由 stopRun/stopAll 同步触发） */
export type DesktopRunAbortHandler = (reason: string) => void;

/** v7.71 U5-2：停止根路径同步通知（演出/观察/移动停止挂在此处；幂等、非阻塞、异常吞掉） */
export type DesktopRunStopReason = 'run_stopped' | 'stop_all';

export interface DesktopRunStopEvent {
  runId: string;
  runGeneration: number;
  stopEpoch: number;
  reason: DesktopRunStopReason;
  source: TaskCancelSource;
}

export type DesktopRunStopListener = (event: DesktopRunStopEvent) => void;

function requireCancelSource(
  value: TaskCancelSource | undefined,
  fallback: TaskCancelSource,
): TaskCancelSource {
  if (value === undefined) return fallback;
  if (!(TASK_CANCEL_SOURCES as readonly string[]).includes(value)) {
    throw new Error(`非法取消来源：${String(value)}`);
  }
  return value;
}

interface AbortBinding {
  runGeneration: number;
  handler: DesktopRunAbortHandler;
}

function requireRunId(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('runId 必须是非空字符串');
  }
  return value;
}

function requireGeneration(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} 必须是非负安全整数`);
  }
  return value;
}

function snapshot(state: DesktopRunControlState): DesktopRunControlState {
  return { ...state };
}

export class DesktopRunControlRegistry {
  private readonly states = new Map<string, DesktopRunControlState>();
  private readonly aborts = new Map<string, AbortBinding>();
  private readonly stopListeners = new Set<DesktopRunStopListener>();
  private readonly maxStates: number;

  constructor(options: DesktopRunControlRegistryOptions = {}) {
    this.maxStates =
      Number.isInteger(options.maxStates) && (options.maxStates as number) > 0
        ? (options.maxStates as number)
        : 1024;
  }

  /** 登记运行代际；同一 runId 活跃时幂等，停止后重新登记进入下一代际 */
  beginRun(runId: string, options: { runGeneration?: number } = {}): DesktopRunControlState {
    const id = requireRunId(runId);
    const existing = this.states.get(id);
    if (existing && !existing.stopped) return snapshot(existing);
    const runGeneration =
      options.runGeneration !== undefined
        ? requireGeneration(options.runGeneration, 'runGeneration')
        : existing
          ? existing.runGeneration + 1
          : 1;
    const state: DesktopRunControlState = {
      runId: id,
      runGeneration,
      stopEpoch: existing ? existing.stopEpoch + 1 : 1,
      stopped: false,
    };
    this.states.set(id, state);
    this.trim();
    return snapshot(state);
  }

  get(runId: string): DesktopRunControlState | null {
    const state = this.states.get(runId);
    return state ? snapshot(state) : null;
  }

  /**
   * 登记运行代际的停止回调；返回注销函数（只清理自身代际绑定，旧 finally 不误触新代际）。
   * 同一 runId 新代际覆盖旧绑定；旧代际注销函数调用时不会删除新绑定。
   */
  registerAbort(runId: string, runGeneration: number, handler: DesktopRunAbortHandler): () => void {
    const id = requireRunId(runId);
    const gen = requireGeneration(runGeneration, 'runGeneration');
    if (typeof handler !== 'function') throw new Error('handler 必须是函数');
    const binding: AbortBinding = { runGeneration: gen, handler };
    this.aborts.set(id, binding);
    return () => {
      if (this.aborts.get(id) === binding) this.aborts.delete(id);
    };
  }

  /** 登记停止监听（幂等解绑；stopRun/stopAll 同步触发，旧代际/停止后不再触达新代际） */
  registerStopListener(listener: DesktopRunStopListener): () => void {
    if (typeof listener !== 'function') throw new Error('listener 必须是函数');
    this.stopListeners.add(listener);
    return () => {
      this.stopListeners.delete(listener);
    };
  }

  /** 单任务停止/急停：停止并递增 stopEpoch；未登记 run 也写入停止墓碑（基线 epoch=1 失效） */
  stopRun(
    runId: string,
    options: { runGeneration?: number; source?: TaskCancelSource } = {},
  ): DesktopRunControlState {
    const id = requireRunId(runId);
    const source = requireCancelSource(options.source, 'run-cancel');
    const existing = this.states.get(id);
    if (existing) {
      const firstStop = !existing.stopped;
      if (firstStop) {
        existing.stopped = true;
        existing.stopEpoch += 1;
      }
      if (firstStop) {
        this.invokeAbort(id, existing.runGeneration, 'run_stopped');
        this.notifyStopped(existing, 'run_stopped', source);
      }
      return snapshot(existing);
    }
    const state: DesktopRunControlState = {
      runId: id,
      runGeneration:
        options.runGeneration !== undefined
          ? requireGeneration(options.runGeneration, 'runGeneration')
          : 1,
      stopEpoch: 2,
      stopped: true,
    };
    this.states.set(id, state);
    this.trim();
    this.invokeAbort(id, state.runGeneration, 'run_stopped');
    this.notifyStopped(state, 'run_stopped', source);
    return snapshot(state);
  }

  /** 全局急停：所有仍活跃的已登记 run 停止并递增各自 stopEpoch；返回被停止的 runId 列表 */
  stopAll(source?: TaskCancelSource): string[] {
    const cancelSource = requireCancelSource(source, 'emergency-stop');
    const stopped: string[] = [];
    for (const state of this.states.values()) {
      if (state.stopped) continue;
      state.stopped = true;
      state.stopEpoch += 1;
      stopped.push(state.runId);
    }
    for (const runId of stopped) {
      const state = this.states.get(runId);
      if (state) {
        this.invokeAbort(runId, state.runGeneration, 'stop_all');
        this.notifyStopped(state, 'stop_all', cancelSource);
      }
    }
    return stopped;
  }

  /**
   * 运行终态/旧 finally 清理：只停止匹配 runId+runGeneration 的记录（递增 stopEpoch 作墓碑）。
   * 代际不匹配返回 false 且不触碰新代际/新急停状态。
   */
  releaseRun(runId: string, runGeneration: number): boolean {
    const id = requireRunId(runId);
    const gen = requireGeneration(runGeneration, 'runGeneration');
    const state = this.states.get(id);
    if (!state || state.runGeneration !== gen) return false;
    if (!state.stopped) {
      state.stopped = true;
      state.stopEpoch += 1;
    }
    const binding = this.aborts.get(id);
    if (binding && binding.runGeneration === gen) this.aborts.delete(id);
    return true;
  }

  /**
   * 在线 redeem 复核：run 已停止（RUN_CANCELLED）、stopEpoch 变化（STOP_EPOCH_CHANGED）、
   * runGeneration 不匹配（GENERATION_MISMATCH）或未登记 runId（RUN_NOT_REGISTERED）均拒绝。
   * v7.10 P2-4：task/chat/flow/subagent 均须在入口 beginRun 登记；未登记视为代际失效 fail-closed。
   */
  checkTicket(input: DesktopRunControlTicketInput): RunControlTicketCheck {
    const runId = requireRunId(input.runId);
    const runGeneration = requireGeneration(input.runGeneration, 'runGeneration');
    const stopEpoch = requireGeneration(input.stopEpoch, 'stopEpoch');
    const state = this.states.get(runId);
    if (!state) return { ok: false, reasonCode: 'RUN_NOT_REGISTERED' };
    if (state.runGeneration !== runGeneration) {
      return { ok: false, reasonCode: 'GENERATION_MISMATCH' };
    }
    if (state.stopEpoch !== stopEpoch) {
      return { ok: false, reasonCode: 'STOP_EPOCH_CHANGED' };
    }
    if (state.stopped) return { ok: false, reasonCode: 'RUN_CANCELLED' };
    return { ok: true };
  }

  private invokeAbort(runId: string, runGeneration: number, reason: string): void {
    const binding = this.aborts.get(runId);
    if (!binding || binding.runGeneration !== runGeneration) return;
    try {
      binding.handler(reason);
    } catch {
      // 中止回调失败不阻断停止状态推进
    }
  }

  private notifyStopped(
    state: DesktopRunControlState,
    reason: DesktopRunStopReason,
    source: TaskCancelSource,
  ): void {
    const event: DesktopRunStopEvent = {
      runId: state.runId,
      runGeneration: state.runGeneration,
      stopEpoch: state.stopEpoch,
      reason,
      source,
    };
    for (const listener of [...this.stopListeners]) {
      try {
        listener({ ...event });
      } catch {
        // 停止监听失败不阻断停止状态推进
      }
    }
  }

  private trim(): void {
    if (this.states.size <= this.maxStates) return;
    for (const [runId, state] of this.states) {
      if (this.states.size <= this.maxStates) break;
      if (state.stopped) {
        this.states.delete(runId);
        this.aborts.delete(runId);
      }
    }
  }
}
