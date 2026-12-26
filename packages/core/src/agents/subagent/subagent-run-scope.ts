import { beginRunControlScope, type RunControlScope } from '../../services/action-tickets/run-scope';
import type { DesktopRunControlRegistry } from '../../services/action-tickets/run-control';
import type { ApprovalRegistry } from '../../work-signal/approval-registry';

/** v7.10 Task 5：外部代理运行的 runControl 绑定与取消辅助（外迁守行数门禁）。 */
export interface SubagentPendingRun {
  controller: AbortController;
  cancelled: boolean;
  runScope?: RunControlScope;
}

interface SubagentRunControlDeps {
  desktopRunControl?: DesktopRunControlRegistry;
  cancelRunTickets?: (runId: string, runGeneration?: number) => void;
  approvals: ApprovalRegistry;
}

export function attachSubagentRunScope(
  deps: SubagentRunControlDeps,
  runId: string,
  entry: SubagentPendingRun,
): void {
  entry.runScope = beginRunControlScope({
    runControl: deps.desktopRunControl,
    runId,
    abortController: entry.controller,
    ...(deps.cancelRunTickets ? { cancelRunTickets: deps.cancelRunTickets } : {}),
    onStop: () => {
      entry.cancelled = true;
      deps.approvals.resolve(runId, { action: 'deny' });
    },
  });
}

export function cancelSubagentPending(
  deps: SubagentRunControlDeps,
  runId: string,
  entry: SubagentPendingRun,
): void {
  deps.desktopRunControl?.stopRun(runId, { runGeneration: entry.runScope?.runGeneration });
  entry.cancelled = true;
  deps.approvals.resolve(runId, { action: 'deny' });
  entry.controller.abort();
}

export function cancelAllSubagentPending(
  deps: SubagentRunControlDeps,
  pending: Map<string, SubagentPendingRun>,
  onlyIds?: readonly string[],
): number {
  const filter = onlyIds ? new Set(onlyIds) : null;
  let count = 0;
  for (const [id, entry] of [...pending]) {
    if (filter && !filter.has(id)) continue;
    cancelSubagentPending(deps, id, entry);
    count += 1;
  }
  return count;
}

export function finishSubagentRunScope(entry: SubagentPendingRun | undefined): void {
  try {
    entry?.runScope?.finish();
  } catch {
    // 清理失败不阻断终态
  }
}
