/** 桌面动作运行控制类型与校验辅助（批次 18 从 run-control.ts 外提，守 260 行预警） */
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

export function requireCancelSource(
  value: TaskCancelSource | undefined,
  fallback: TaskCancelSource,
): TaskCancelSource {
  if (value === undefined) return fallback;
  if (!(TASK_CANCEL_SOURCES as readonly string[]).includes(value)) {
    throw new Error(`非法取消来源：${String(value)}`);
  }
  return value;
}

export interface AbortBinding {
  runGeneration: number;
  handler: DesktopRunAbortHandler;
}

export function requireRunId(value: unknown): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new Error('runId 必须是非空字符串');
  }
  return value;
}

export function requireGeneration(value: unknown, field: string): number {
  if (typeof value !== 'number' || !Number.isSafeInteger(value) || value < 0) {
    throw new Error(`${field} 必须是非负安全整数`);
  }
  return value;
}

export function snapshot(state: DesktopRunControlState): DesktopRunControlState {
  return { ...state };
}
