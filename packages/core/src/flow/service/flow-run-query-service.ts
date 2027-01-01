import {
  createWorkflowRepository,
  createWorkflowRunRepository,
  type DatabaseInstance,
  type RunListFilter,
  type WorkflowRepository,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { FLOW_RUN_RESUMABLE_STATUSES } from '@wbfm/shared/types';
import type { FlowRunVersionCheck } from '@wbfm/shared/types';
import { diffRunGraph, parseRunGraphSnapshot } from '../reliability/run-snapshot';

/**
 * v7.70 ARC-04 第二批：工作流运行查询（列表/详情/重放前置校验/事件回放节点）
 * 从 HTTP 路由下沉到 core；运行控制与状态订阅仍由 flowRunner/flowReliability 负责。
 */
export function listFlowRunSummaries(db: DatabaseInstance, filter: RunListFilter = {}) {
  const repo = createWorkflowRunRepository(db);
  const workflows = createWorkflowRepository(db);
  const runs = repo.listRuns(filter);
  return runs.map((run) => {
    const wf = workflows.getWorkflow(run.workflowId);
    // 失败/中断运行给出可重放的节点（失败节点优先；无失败记录时不暴露节点重放）
    let replayNodeId: string | null = null;
    if (FLOW_RUN_RESUMABLE_STATUSES.includes(run.status)) {
      const failed = repo
        .listNodeExecutions(run.id)
        .filter((node) => node.status === 'failed')
        .at(-1);
      replayNodeId = failed?.nodeId ?? null;
    }
    return {
      runId: run.id,
      workflowId: run.workflowId,
      workflowName: wf?.name ?? '(已删除流程)',
      status: run.status,
      trigger: run.trigger,
      version: run.version,
      parentRunId: run.parentRunId,
      resumedFromNode: run.resumedFromNode,
      createdAt: run.createdAt,
      startedAt: run.startedAt,
      finishedAt: run.finishedAt,
      replayNodeId,
      ...(run.error ? { error: run.error } : {}),
    };
  });
}

/** 运行详情 + 逐节点执行记录 + v5.0 版本差异检查 */
export function getFlowRunDetail(
  db: DatabaseInstance,
  runId: string,
  options: { workflows: WorkflowRepository; isActive: (runId: string) => boolean },
) {
  const repo = createWorkflowRunRepository(db);
  const run = repo.getRun(runId);
  if (!run) throw ApiError.notFound('工作流运行', runId);
  const nodes = repo.listNodeExecutions(runId);
  const snapshot =
    parseRunGraphSnapshot(repo.getGraphSnapshot(runId)?.graphJson) ??
    options.workflows.getVersion(run.workflowId, run.version)?.graph ??
    null;
  const current = options.workflows.getProductionVersion(run.workflowId);
  const failedNodeId = nodes.filter((node) => node.status === 'failed').at(-1)?.nodeId ?? null;
  const versionCheck: FlowRunVersionCheck = snapshot
    ? diffRunGraph({
        snapshot,
        current: current?.graph ?? null,
        runVersion: run.version,
        currentVersion: current?.version ?? null,
        failedNodeId,
      })
    : {
        runVersion: run.version,
        currentVersion: current?.version ?? null,
        addedNodeIds: [],
        removedNodeIds: [],
        changedNodeIds: [],
        canResumeFromFailedNode: false,
        reason: 'graph_unavailable',
      };
  return { run, nodes, active: options.isActive(runId), versionCheck };
}

export function getFlowRunOrNull(db: DatabaseInstance, runId: string) {
  return createWorkflowRunRepository(db).getRun(runId);
}

export function getFlowRunOrThrow(db: DatabaseInstance, runId: string) {
  const run = getFlowRunOrNull(db, runId);
  if (!run) throw ApiError.notFound('工作流运行', runId);
  return run;
}

/**
 * 公开端点归属查询：仅返回由该端点触发的运行（endpoint_id 隔离）；
 * 越权与不存在统一返回 null，由 public 路由决定 404 响应形态。
 */
export function getFlowRunForEndpoint(db: DatabaseInstance, runId: string, endpointId: string) {
  const repo = createWorkflowRunRepository(db);
  const run = repo.getRun(runId);
  if (!run || run.endpointId !== endpointId) return null;
  return run;
}

/** 重放前置校验：父运行必须存在；指定 nodeId 时必须属于该运行的节点执行记录 */
export function getFlowRunReplayParent(db: DatabaseInstance, runId: string, nodeId?: string) {
  const repo = createWorkflowRunRepository(db);
  const parent = repo.getRun(runId);
  if (!parent) throw ApiError.notFound('工作流运行', runId);
  if (nodeId) {
    const executions = repo.listNodeExecutions(runId);
    if (!executions.some((node) => node.nodeId === nodeId)) {
      throw new ApiError('VALIDATION_ERROR', '重放起点节点不属于该运行');
    }
  }
  return parent;
}

/** 事件回放所需的节点执行记录（SSE 回放端口；不暴露仓储实例） */
export function listFlowRunNodes(db: DatabaseInstance, runId: string) {
  return createWorkflowRunRepository(db).listNodeExecutions(runId);
}
