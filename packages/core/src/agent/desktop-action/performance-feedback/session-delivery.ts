import type { PerformanceIntent, TaskPerformanceState } from '@wbfm/shared/schemas';
import type { TaskPerformanceFeedbackPort } from './types';

export function cloneState(state: TaskPerformanceState): TaskPerformanceState {
  return JSON.parse(JSON.stringify(state)) as TaskPerformanceState;
}

/** 发送 Intent：异步/同步失败都不改写执行事实 */
export function deliverIntent(
  port: TaskPerformanceFeedbackPort | null,
  intent: PerformanceIntent,
): void {
  if (!port) return;
  try {
    const pending = port.emit(intent);
    if (pending && typeof (pending as Promise<void>).then === 'function') {
      void (pending as Promise<void>).catch(() => { /* 结果表达/预动作发送失败不改写执行事实 */ });
    }
  } catch {
    // 结果表达/预动作发送失败不改写执行事实
  }
}

/** 取消预动作 Intent：失败不影响停止结论 */
export function cancelPreIntentDelivery(
  port: TaskPerformanceFeedbackPort | null,
  intentId: string,
): void {
  const cancel = port?.cancel;
  if (!cancel) return;
  try {
    const pending = cancel.call(port, intentId);
    if (pending && typeof (pending as Promise<void>).then === 'function') {
      void (pending as Promise<void>).catch(() => { /* 取消预动作失败不影响停止结论 */ });
    }
  } catch {
    // 取消预动作失败不影响停止结论
  }
}
