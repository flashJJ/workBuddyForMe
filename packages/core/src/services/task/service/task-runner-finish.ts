/** 任务运行终态收敛 helper（从 task-runner-service.ts 外提，守 260 行预警） */
import type { createTaskRunRepository } from '@wbfm/database';
import type { TaskRunView } from '@wbfm/shared/schemas';
import type { TaskLoopEvent } from '../../../agent/control';
import type { RunEventBus } from '../../../agents/runtime/run-event-bus';
import type { ServiceDeps } from '../../base/deps';
import type { DesktopRunControlRegistry } from '../../action-tickets/index';

interface FinishableEntry {
  bus: RunEventBus<TaskLoopEvent>;
  runGeneration: number;
}

export function finishTaskRun<E extends FinishableEntry>(params: {
  runId: string;
  active: Map<string, E>;
  repo: ReturnType<typeof createTaskRunRepository>;
  deps: ServiceDeps;
  extra: { onComplete?: (run: TaskRunView) => void; runControl?: DesktopRunControlRegistry };
}): void {
  const { runId, active, repo, deps, extra } = params;
  const entry = active.get(runId);
  if (!entry) return;
    entry.bus.close();
    active.delete(runId);
    repo.clearLease(runId);
    const latest = repo.getRun(runId);
    if (latest) {
      // v2.13 M3：运行生命周期审计（失败只告警，不阻断终态回投）
      deps.audit?.safeAppend({
        kind: latest.originScheduledTaskId ? 'scheduled_run_finished' : 'run_finished',
        actor: 'agent',
        runId: latest.id,
        conversationId: latest.conversationId || null,
        policyHash: latest.policyHash,
        outcome: latest.stopReason ? `${latest.status}:${latest.stopReason}` : latest.status,
      });
      try {
        // v7.10 R1-4：终态清理异步非阻塞、失败吞错，不得阻断终态投递
        void deps.closeBrowserSession?.(latest.id)?.catch(() => { /* 终态浏览器清理异步非阻塞，失败不阻断终态投递 */ });
      } catch {
        // 同步异常同样吞掉
      }
      try {
        // v7.10 Task 2/5：终态/失败收敛仅清理自身 runId+runGeneration 的授权与未用票据
        extra.runControl?.releaseRun(latest.id, entry.runGeneration);
        deps.taskGrants?.clearRun(latest.id, entry.runGeneration);
        deps.cancelRunTickets?.(latest.id, entry.runGeneration);
      } catch {
        // 清理异常吞掉
      }
      extra.onComplete?.(latest);
    }
}
