import type { DesktopRunControlRegistry } from '@wbfm/core/services';

/**
 * v7.10 Task 5：统一急停入口。
 * 1) runControl.stopAll() 同步推进所有已登记 run（task/chat/flow/subagent）的 stopEpoch 并触发中止回调；
 * 2) 按 runId+runGeneration 立即取消未用票与未提交授权；
 * 3) taskRunner.stopAll() 完成任务取消/票据清理/角色移动停止；
 * 4) flow/subagent 显式 cancel 兜底审批拒绝与终态收敛（与 abort 回调幂等）。
 */
export interface StopAllRunsInput {
  desktopRunControl: DesktopRunControlRegistry;
  cancelRunTickets?: (runId: string, runGeneration?: number) => void;
  taskRunner: { stopAll(): number };
  flowRunner: { activeRunIds(): string[]; cancel(runId: string): boolean };
  subagentRuns: { cancelAll(): number };
}

export function createStopAllRuns(input: StopAllRunsInput): () => number {
  return () => {
    const stoppedIds = input.desktopRunControl.stopAll();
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
      subagents = input.subagentRuns.cancelAll();
    } catch {
      // 单个外部代理取消失败不阻断急停
    }
    return Math.max(stoppedIds.length, tasks, subagents);
  };
}
