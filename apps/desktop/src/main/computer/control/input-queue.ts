/**
 * v7.8 Task 6：桌面键鼠输入串行队列 + 急停取消。
 * - 同一时刻只执行一个输入动作，避免并发点击/按键交叉；
 * - 急停取消队列中尚未开始的输入，并中断正在动作前延迟中的输入（AbortSignal）；
 * - 已经发出的点击/按键在物理上不可撤回（UI 与审计保留提示），本队列不谎称已撤回；
 * - v7.10 Task 5：本地急停同步递增 stop epoch；入队可带 redeem lease deadline，
 *   排队期间超期或跨 stop epoch 的任务在真正调用 nut-js 前拒绝（pre_execution，不谎称执行）。
 */
export interface InputOperationQueue {
  enqueue<T>(
    task: (signal: AbortSignal) => Promise<T>,
    options?: { deadline?: number },
  ): Promise<T>;
  /** 取消待执行与延迟中的输入；返回本次受影响的动作数（含已发出但无法撤回的进行中动作） */
  emergencyStop(): number;
  pendingCount(): number;
  /** v7.10 Task 5：本地 stop epoch（每次急停同步 +1；write guard 用于检测 redeem 窗口内急停） */
  currentStopEpoch(): number;
}

function inputAborted(): Error & { status?: number; code?: string } {
  const error = new Error('input_aborted') as Error & { status?: number; code?: string };
  error.name = 'AbortError';
  error.status = 409;
  error.code = 'input_aborted';
  return error;
}

function queueRejected(code: 'input_lease_expired' | 'input_stop_epoch_changed', status: number) {
  const error = new Error(code) as Error & { status?: number; code?: string };
  error.name = 'AbortError';
  error.status = status;
  error.code = code;
  return error;
}

interface PendingJob {
  controller: AbortController;
  run: (signal: AbortSignal) => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
  epoch: number;
  deadline?: number;
}

export function createInputOperationQueue(): InputOperationQueue {
  const pending: PendingJob[] = [];
  let active: PendingJob | null = null;
  let draining = false;
  let stopEpoch = 0;

  const drain = async (): Promise<void> => {
    if (draining) return;
    draining = true;
    try {
      while (pending.length > 0) {
        const job = pending.shift()!;
        if (job.epoch !== stopEpoch) {
          job.reject(queueRejected('input_stop_epoch_changed', 409));
          continue;
        }
        if (job.deadline !== undefined && Date.now() > job.deadline) {
          job.reject(queueRejected('input_lease_expired', 503));
          continue;
        }
        active = job;
        try {
          job.resolve(await job.run(job.controller.signal));
        } catch (error) {
          job.reject(error);
        } finally {
          active = null;
        }
      }
    } finally {
      draining = false;
    }
  };

  return {
    enqueue<T>(
      task: (signal: AbortSignal) => Promise<T>,
      options?: { deadline?: number },
    ): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        const deadline =
          options?.deadline !== undefined && Number.isFinite(options.deadline)
            ? options.deadline
            : undefined;
        pending.push({
          controller: new AbortController(),
          run: task as (signal: AbortSignal) => Promise<unknown>,
          resolve: resolve as (value: unknown) => void,
          reject,
          epoch: stopEpoch,
          ...(deadline !== undefined ? { deadline } : {}),
        });
        void drain();
      });
    },
    emergencyStop(): number {
      stopEpoch += 1;
      let cancelled = 0;
      const queued = pending.splice(0, pending.length);
      for (const job of queued) {
        job.controller.abort();
        job.reject(inputAborted());
        cancelled += 1;
      }
      if (active) {
        active.controller.abort();
        cancelled += 1;
      }
      return cancelled;
    },
    pendingCount(): number {
      return pending.length + (active ? 1 : 0);
    },
    currentStopEpoch(): number {
      return stopEpoch;
    },
  };
}
