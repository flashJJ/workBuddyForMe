import { TASK_CANCEL_SOURCES, type TaskCancelSource } from '@wbfm/shared/schemas';
import type { DesktopRunControlRegistry } from '@wbfm/core/services';

/**
 * v7.10 Task 5：统一急停入口。
 * 1) runControl.stopAll() 同步推进所有已登记 run（task/chat/flow/subagent）的 stopEpoch 并触发中止回调；
 * 2) 按 runId+runGeneration 立即取消未用票与未提交授权；
 * 3) taskRunner.stopAll() 完成任务取消/票据清理/角色移动停止；
 * 4) flow/subagent 显式 cancel 兜底审批拒绝与终态收敛（与 abort 回调幂等）。
 */
interface StopAllRunsInput {
  desktopRunControl: DesktopRunControlRegistry;
  cancelRunTickets?: (runId: string, runGeneration?: number) => void;
  /** v7.71 U5-2：同步停止演出 Intent/观察定时器（在 stopAll 推进代际后立即触发，幂等、不等待异步清理） */
  stopPerformance?: (source: TaskCancelSource, reason: string) => void;
  taskRunner: { stopAll(): number };
  flowRunner: { activeRunIds(): string[]; cancel(runId: string): boolean };
  /** v7.39：按 runControl 已登记 stoppedIds 过滤，只清自己登记的外部代理 */
  subagentRuns: { cancelAll(onlyIds?: readonly string[]): number };
}

export function createStopAllRuns(input: StopAllRunsInput): (source?: TaskCancelSource) => number {
  return (source) => {
    const cancelSource: TaskCancelSource =
      source && (TASK_CANCEL_SOURCES as readonly string[]).includes(source)
        ? source
        : 'emergency-stop';
    const stoppedIds = input.desktopRunControl.stopAll(cancelSource);
    try {
      input.stopPerformance?.(cancelSource, 'stop_all');
    } catch {
      // 演出/观察停止失败不阻断急停
    }
    for (const runId of stoppedIds) {
      try {
        const state = input.desktopRunControl.get(runId);
        input.cancelRunTickets?.(runId, state?.runGeneration);
      } catch {
        // 票据清理失败不阻断急停
      }
    }
    let tasks = 0;
    try {
      tasks = input.taskRunner.stopAll();
    } catch {
      // 任务停止失败不阻断其它运行急停
    }
    for (const runId of input.flowRunner.activeRunIds()) {
      try {
        input.flowRunner.cancel(runId);
      } catch {
        // 单个 flow 取消失败不阻断急停
      }
    }
    let subagents = 0;
    try {
      subagents = input.subagentRuns.cancelAll(stoppedIds);
    } catch {
      // 单个外部代理取消失败不阻断急停
    }
    return Math.max(stoppedIds.length, tasks, subagents);
  };
}
