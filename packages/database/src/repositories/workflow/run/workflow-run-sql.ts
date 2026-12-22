/** 工作流运行仓储列投影与列表过滤构造（批次 24 从 workflow-run-repo.ts 外提，守 260 行预警） */
import type { RecoverableRuns, RunListFilter } from '../workflow-run-types';

export const RUN_COLUMNS = `id, workflow_id, version, trigger, status, input_json, output_json,
  error_json, conversation_id, wait_node_id, started_at, finished_at, created_at,
  endpoint_id, parent_run_id, resumed_from_node, interrupt_reason,
  graph_hash, replay_batch_id`;

export function buildRunListQuery(filter: RunListFilter = {}): {
  clause: string;
  params: Record<string, unknown>;
  limit: number;
} {
      const where: string[] = [];
      const params: Record<string, unknown> = {};
      if (filter.trigger) {
        where.push('trigger = @trigger');
        params.trigger = filter.trigger;
      }
      if (filter.status) {
        where.push('status = @status');
        params.status = filter.status;
      }
      if (filter.workflowId) {
        where.push('workflow_id = @workflowId');
        params.workflowId = filter.workflowId;
      }
      if (filter.endpointId) {
        where.push('endpoint_id = @endpointId');
        params.endpointId = filter.endpointId;
      }
      const clause = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
      const limit = Math.min(filter.limit ?? 100, 200);
  return { clause, params, limit };
}

export function splitRecoverableRuns(
  rows: Array<{ id: string; status: string }>,
  activeIds: ReadonlySet<string>,
): RecoverableRuns {
  const result: RecoverableRuns = { queued: [], interrupted: [] };
  for (const row of rows) {
    if (activeIds.has(row.id)) continue;
    if (row.status === 'queued') result.queued.push(row.id);
    else result.interrupted.push(row.id);
  }
  return result;
}
