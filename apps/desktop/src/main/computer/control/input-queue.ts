/**
 * v7.8 Task 6：桌面键鼠输入串行队列 + 急停取消。
 * - 同一时刻只执行一个输入动作，避免并发点击/按键交叉；
 * - 急停取消队列中尚未开始的输入，并中断正在动作前延迟中的输入（AbortSignal）；
 * - 已经发出的点击/按键在物理上不可撤回（UI 与审计保留提示），本队列不谎称已撤回。
 */
export interface InputOperationQueue {
  enqueue<T>(task: (signal: AbortSignal) => Promise<T>): Promise<T>;
  /** 取消待执行与延迟中的输入；返回本次受影响的动作数（含已发出但无法撤回的进行中动作） */
  emergencyStop(): number;
  pendingCount(): number;
}

function inputAborted(): Error & { status?: number; code?: string } {
  const error = new Error('input_aborted') as Error & { status?: number; code?: string };
  error.name = 'AbortError';
  error.status = 409;
  error.code = 'input_aborted';
  return error;
}

interface PendingJob {
  controller: AbortController;
  run: (signal: AbortSignal) => Promise<unknown>;
  resolve: (value: unknown) => void;
  reject: (reason: unknown) => void;
}

export function createInputOperationQueue(): InputOperationQueue {
  const pending: PendingJob[] = [];
  let active: PendingJob | null = null;
  let draining = false;

  const drain = async (): Promise<void> => {
    if (draining) return;
    draining = true;
    try {
      while (pending.length > 0) {
        const job = pending.shift()!;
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
    enqueue<T>(task: (signal: AbortSignal) => Promise<T>): Promise<T> {
      return new Promise<T>((resolve, reject) => {
        pending.push({
          controller: new AbortController(),
          run: task as (signal: AbortSignal) => Promise<unknown>,
          resolve: resolve as (value: unknown) => void,
          reject,
        });
        void drain();
      });
    },
    emergencyStop(): number {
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
  };
}
