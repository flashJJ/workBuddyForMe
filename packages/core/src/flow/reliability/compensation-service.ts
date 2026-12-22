import {
  FLOW_COMPENSATION_BACKOFF_MS,
  FLOW_COMPENSATION_MAX_ATTEMPTS,
} from '@wbfm/shared/schemas';
import {
  isUnattendedFlowTrigger,
  type FlowRunCompensationView,
  type WorkflowRunView,
} from '@wbfm/shared/types';
import { classifyFlowRunError } from './failure-classifier';
import {
  createCompensationTransitions,
  type FlowCompensationDeps,
  type FlowCompensationRecoverResult,
} from './compensation-service-transitions';

export type { FlowCompensationDeps, FlowCompensationRecoverResult };

/**
 * v5.0 失败补偿队列：
 * - 仅无人值守 failed + 可重试错误；
 * - 原运行 + 最多 3 次重试（30s/2m/10m）；
 * - 补偿重放走 run-replay-service 的快照模式；
 * - 同流程有在途运行时顺延 60s，不消耗尝试次数。
 */

export interface FlowCompensationService {
  onRunTerminal(run: WorkflowRunView): void;
  sweep(now?: Date): { claimed: number; started: number; deferred: number; cancelled: number };
  /** v5.0：进程重启后收敛停留在 retrying 的补偿（claim 后崩溃或重放被中断） */
  recover(): FlowCompensationRecoverResult;
  list(workflowId: string): FlowRunCompensationView[];
  lastSweepAt(): string | null;
}

export function createFlowCompensationService(
  deps: FlowCompensationDeps,
): FlowCompensationService {
  const now = deps.now ?? (() => new Date());
  let lastSweep: string | null = null;
  const { appendAudit, handleRetryResult, recover } = createCompensationTransitions(deps, now);

  function onRunTerminal(run: WorkflowRunView): void {
    const existing = deps.compensations.getByLastRun(run.id);
    if (existing) {
      handleRetryResult(existing, run);
      return;
    }
    if (run.status !== 'failed' || run.parentRunId) return;
    if (!isUnattendedFlowTrigger(run.trigger)) return;
    if (deps.compensations.getByRootRun(run.id)) return;
    const workflow = deps.workflows.getWorkflow(run.workflowId);
    if (!workflow || workflow.status === 'disabled') return;
    const error = classifyFlowRunError(run.error ?? { code: 'flow/run-failed', message: '未知错误' });
    if (!error.retryable) return;

    const nextRetryAt = new Date(now().getTime() + FLOW_COMPENSATION_BACKOFF_MS[0]).toISOString();
    deps.compensations.create({
      rootRunId: run.id,
      workflowId: run.workflowId,
      attempt: 1,
      nextRetryAt,
      lastErrorJson: JSON.stringify(error),
    });
    appendAudit('flow_compensation_scheduled', run, {
      rootRunId: run.id,
      workflowId: run.workflowId,
      attempt: 1,
      nextRetryAt,
    });
  }

  function sweep(at = now()) {
    const result = { claimed: 0, started: 0, deferred: 0, cancelled: 0 };
    const due = deps.compensations.listDue(at.toISOString(), 100);
    for (const item of due) {
      const workflow = deps.workflows.getWorkflow(item.workflowId);
      if (!workflow || workflow.status === 'disabled') {
        deps.compensations.markCancelled(item.id);
        result.cancelled += 1;
        continue;
      }
      if (item.attempt > FLOW_COMPENSATION_MAX_ATTEMPTS) {
        deps.compensations.markExhausted(
          item.id,
          JSON.stringify(item.lastError ?? { code: 'flow/compensation-exhausted', message: '补偿次数已用尽' }),
        );
        continue;
      }
      const expected = item.nextRetryAt;
      if (!expected || !deps.compensations.claim(item.id, expected)) continue;
      result.claimed += 1;
      if (deps.runs.hasActiveRun(item.workflowId)) {
        deps.compensations.markPending(
          item.id,
          item.attempt,
          new Date(at.getTime() + 60_000).toISOString(),
          JSON.stringify(item.lastError ?? { code: 'flow/compensation-deferred', message: '流程在途，顺延补偿' }),
        );
        result.deferred += 1;
        continue;
      }
      try {
        // 补偿是系统自动重试：沿用原运行的触发方式，保持无人值守策略与交互语义
        const root = deps.runs.getRun(item.rootRunId);
        const replay = deps.replay.replayOne({
          runId: item.lastRunId ?? item.rootRunId,
          mode: 'snapshot',
          nodeMode: 'failed_node',
          trigger: root?.trigger ?? 'manual',
        });
        deps.compensations.markRetrying(item.id, replay.runId);
        result.started += 1;
      } catch (error) {
        deps.compensations.markExhausted(
          item.id,
          JSON.stringify({
            code: 'flow/compensation-replay-failed',
            message: error instanceof Error ? error.message : String(error),
          }),
        );
      }
    }
    lastSweep = at.toISOString();
    return result;
  }

  return {
    onRunTerminal,
    sweep,
    recover,
    list: (workflowId) => deps.compensations.listByWorkflow(workflowId),
    lastSweepAt: () => lastSweep,
  };
}
