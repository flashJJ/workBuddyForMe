/**
 * v7.10 Task 5：桌面动作运行控制代际（runGeneration / stopEpoch / stopped）。
 * - 单任务停止、/api/tasks/stop-all、关窗与桌面本地急停都推进同一 run 的 stopEpoch；
 * - 在线 redeem 复核用它判定“run 是否仍活跃且 stopEpoch 未变”；
 * - 旧 finally/release 只按自身 runId+runGeneration 清理，不触碰新代际；
 * - 纯内存、同步 CAS（单线程无 await 区间），不落盘。
 */

export type RunControlTicketCheck =
  | { ok: true }
  | { ok: false; reasonCode: 'RUN_CANCELLED' | 'STOP_EPOCH_CHANGED' | 'GENERATION_MISMATCH' };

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

  /** 单任务停止/急停：停止并递增 stopEpoch；未登记 run 也写入停止墓碑（基线 epoch=1 失效） */
  stopRun(runId: string, options: { runGeneration?: number } = {}): DesktopRunControlState {
    const id = requireRunId(runId);
    const existing = this.states.get(id);
    if (existing) {
      if (!existing.stopped) {
        existing.stopped = true;
        existing.stopEpoch += 1;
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
    return snapshot(state);
  }

  /** 全局急停：所有仍活跃的已登记 run 停止并递增各自 stopEpoch；返回被停止的 runId 列表 */
  stopAll(): string[] {
    const stopped: string[] = [];
    for (const state of this.states.values()) {
      if (state.stopped) continue;
      state.stopped = true;
      state.stopEpoch += 1;
      stopped.push(state.runId);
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
    return true;
  }

  /**
   * 在线 redeem 复核：run 已停止（RUN_CANCELLED）、stopEpoch 变化（STOP_EPOCH_CHANGED）
   * 或 runGeneration 不匹配（GENERATION_MISMATCH）均拒绝。
   * 未登记 runId（chat/flow 非任务入口）不在此层判定，仍受目标复核与票据状态机约束。
   */
  checkTicket(input: DesktopRunControlTicketInput): RunControlTicketCheck {
    const runId = requireRunId(input.runId);
    const runGeneration = requireGeneration(input.runGeneration, 'runGeneration');
    const stopEpoch = requireGeneration(input.stopEpoch, 'stopEpoch');
    const state = this.states.get(runId);
    if (!state) return { ok: true };
    if (state.runGeneration !== runGeneration) {
      return { ok: false, reasonCode: 'GENERATION_MISMATCH' };
    }
    if (state.stopEpoch !== stopEpoch) {
      return { ok: false, reasonCode: 'STOP_EPOCH_CHANGED' };
    }
    if (state.stopped) return { ok: false, reasonCode: 'RUN_CANCELLED' };
    return { ok: true };
  }

  private trim(): void {
    if (this.states.size <= this.maxStates) return;
    for (const [runId, state] of this.states) {
      if (this.states.size <= this.maxStates) break;
      if (state.stopped) this.states.delete(runId);
    }
  }
}
