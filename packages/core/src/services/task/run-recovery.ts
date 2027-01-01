import {
  createAgentRunRepository,
  createDocumentRepository,
  createMessageRepository,
  createSubagentRunRepository,
  createTaskRunRepository,
  parseTaskStepDispatchEnvelope,
  TASK_STEP_INTERRUPTED_BEFORE_DISPATCH_ERROR,
  TASK_STEP_OUTCOME_UNKNOWN_ERROR,
  type DatabaseInstance,
  type TaskRunRepository,
} from '@wbfm/database';
import type { AuditService } from '../../governance/audit';

/**
 * v7.10 Task 0（TR-0.5）：收敛孤儿运行前结算 running action 步骤。
 * - 有 wbfmDispatch 提交点信封 → 可能已执行：标 ACTION_OUTCOME_UNKNOWN 并保留信封，写 action_outcome_unknown 审计，不重放；
 * - 无提交点信封 → 确定未发出 fetch：标 INTERRUPTED_BEFORE_DISPATCH（不伪造成功）。
 */
function settleOrphanActionSteps(
  repo: TaskRunRepository,
  runId: string,
  audit?: AuditService,
): void {
  for (const step of repo.listSteps(runId)) {
    if (step.kind !== 'action' || step.status !== 'running') continue;
    const envelope = parseTaskStepDispatchEnvelope(step.resultJson);
    if (!envelope) {
      repo.finishStep(step.id, {
        status: 'failed',
        error: TASK_STEP_INTERRUPTED_BEFORE_DISPATCH_ERROR,
      });
      continue;
    }
    // finishStep 未传 resultJson 时保留既有提交点信封，供回放/审计确认结果未知
    repo.finishStep(step.id, { status: 'failed', error: TASK_STEP_OUTCOME_UNKNOWN_ERROR });
    audit?.safeAppend({
      kind: 'action_outcome_unknown',
      actor: 'system',
      runId,
      tool: step.toolName,
      reasonCode: 'INTERRUPTED_AFTER_DISPATCH',
      outcome: [
        'source:recovery',
        `attempt:${envelope.attemptId}`,
        `route:${envelope.route}`,
        `ticket:${envelope.ticketHashPrefix}`,
        `body:${envelope.bodyHashPrefix}`,
        `generation:${envelope.runGeneration}`,
        `stopEpoch:${envelope.stopEpoch}`,
      ].join(';'),
    });
  }
}

/**
 * v2.8：服务重启恢复。进程内 job 全部丢失，DB 中的非终态运行不能保留为
 * running/queued 幽灵；统一收敛为 interrupted（不伪造成功）。
 * v7.10：同步结算孤儿 action 步骤，含 dispatched 标记的按 outcome_unknown 处理。
 * v7.70：同时收敛流式消息（REL-02）、知识编译/摄入（REL-01）与外部代理运行（REL-04）。
 * 幂等：只处理非终态行，重复调用无副作用。
 */
export function recoverInterruptedRunJobs(
  db: DatabaseInstance,
  audit?: AuditService,
): {
  tasks: number;
  agents: number;
  messages: number;
  documents: number;
  subagents: number;
} {
  const taskRepo = createTaskRunRepository(db);
  const agentRepo = createAgentRunRepository(db);
  const messageRepo = createMessageRepository(db);
  const documentRepo = createDocumentRepository(db);
  const subagentRepo = createSubagentRunRepository(db);
  let tasks = 0;
  let agents = 0;

  for (const run of taskRepo.listNonTerminalRuns()) {
    const updated = taskRepo.updateRunStatus(run.id, 'stopped', 'interrupted');
    taskRepo.clearLease(run.id);
    if (updated) {
      settleOrphanActionSteps(taskRepo, run.id, audit);
      tasks += 1;
    }
  }

  for (const run of agentRepo.listRunning()) {
    agentRepo.finalize(run.id, {
      status: 'cancelled',
      errorCode: 'INTERRUPTED',
      errorMessage: '应用重启，运行中断',
    });
    agentRepo.clearLease(run.id);
    agents += 1;
  }

  // REL-02：流式占位消息强杀后没有终态；收敛为 error(INTERRUPTED) 以恢复重试/复制入口。
  const messages = messageRepo.failInterruptedStreaming();
  // REL-01：编译 running / 文档 pending·processing 均无跨进程队列，收敛为 failed。
  const documents =
    documentRepo.failInterruptedCompilations() + documentRepo.failInterruptedIngestions();
  // REL-04：外部代理运行只有本进程内存句柄；无句柄即无真实运行。
  const subagents = subagentRepo.interruptPending();

  return { tasks, agents, messages, documents, subagents };
}

/** 路由发现运行非活跃但仍 running/paused（容器重载竞态）时收敛单条 */
export function convergeOrphanTaskRun(
  db: DatabaseInstance,
  runId: string,
  audit?: AuditService,
): boolean {
  const repo = createTaskRunRepository(db);
  const run = repo.getRun(runId);
  if (!run) return false;
  if (run.status !== 'running' && run.status !== 'paused' && run.status !== 'queued') {
    return false;
  }
  const updated = repo.updateRunStatus(runId, 'stopped', 'interrupted');
  repo.clearLease(runId);
  if (!updated) return false;
  settleOrphanActionSteps(repo, runId, audit);
  return true;
}
