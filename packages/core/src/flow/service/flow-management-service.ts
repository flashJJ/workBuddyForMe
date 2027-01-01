import {
  createKnowledgeRepository,
  createWorkflowEndpointRepository,
  createWorkflowRepository,
  createWorkflowRunRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { flowGraphSchema, type FlowGraph, type WorkflowCreateInput, type WorkflowVersionCreateInput } from '@wbfm/shared/schemas';
import type { FlowDiagnostic, WorkflowView } from '@wbfm/shared/types';
import { compileFlow } from '../compiler';
import { STARTER_FLOWS } from '../starters/starters';
import { diffFlowGraphs } from '../versioning';

/**
 * v7.70 ARC-04 第二批：工作流管理面（列表/新建/克隆/版本/发布/生产版本/校验/对比/端点上下文）
 * 从 HTTP 路由下沉到 core，路由只做参数/请求体校验与响应装配。
 */
export function listFlowSummaries(db: DatabaseInstance) {
  const workflows = createWorkflowRepository(db);
  const runs = createWorkflowRunRepository(db);
  return workflows.listWorkflows().map((wf) => ({
    ...wf,
    lastRunAt: runs.getLatestFinishedAt(wf.id),
  }));
}

export function createFlowDraft(db: DatabaseInstance, input: WorkflowCreateInput): WorkflowView {
  return createWorkflowRepository(db).createWorkflow(input);
}

/**
 * 以某工作流为模板复制可编辑草稿：图优先取当前版本；源已被删除时回落到播种定义（STARTER_FLOWS）。
 */
export function cloneFlow(db: DatabaseInstance, id: string, name: string): WorkflowView {
  const repo = createWorkflowRepository(db);
  const source = repo.getWorkflow(id);
  const starter = STARTER_FLOWS.find((flow) => flow.id === id);
  const graph = (source ? repo.getCurrentVersion(id)?.graph : null) ?? starter?.graph ?? null;
  if (!graph) throw ApiError.notFound('工作流模板', id);
  const wf = repo.createWorkflow({
    name,
    description: source?.description ?? starter?.description ?? '',
    icon: source?.icon ?? starter?.icon,
    color: source?.color ?? starter?.color,
  });
  repo.addVersion(wf.id, graph);
  return wf;
}

/** 仅改 published_version，不动 current_version（编辑器草稿保持原样） */
export function setFlowProductionVersion(
  db: DatabaseInstance,
  id: string,
  version: number,
): WorkflowView {
  const repo = createWorkflowRepository(db);
  if (!repo.getWorkflow(id)) throw ApiError.notFound('工作流', id);
  if (!repo.getVersion(id, version)) {
    throw new ApiError('FLOW_VERSION_NOT_FOUND', `工作流版本不存在：v${version}`);
  }
  const updated = repo.setProductionVersion(id, version);
  if (!updated) throw ApiError.notFound('工作流', id);
  return updated;
}

/**
 * 发布指定版本（缺省=当前保存版本），发布即设为生产；
 * 已有对外端点时置策略待重确认标记，重新确认前公开调用返回 policy_revalidation_required。
 */
export function publishFlowVersion(
  db: DatabaseInstance,
  id: string,
  input: { version?: number },
): WorkflowView {
  const repo = createWorkflowRepository(db);
  if (!repo.getWorkflow(id)) throw ApiError.notFound('工作流', id);
  try {
    const wf = repo.publishVersion(id, input.version);
    if (!wf) throw ApiError.notFound('工作流', id);
    const endpointRepo = createWorkflowEndpointRepository(db);
    const endpoint = endpointRepo.getByWorkflowId(id);
    if (endpoint) endpointRepo.setRevalidation(endpoint.id, true);
    return wf;
  } catch (error) {
    if (error instanceof ApiError) throw error;
    // 无版本可发布等业务错误归一为 422
    throw new ApiError('VALIDATION_ERROR', error instanceof Error ? error.message : '发布失败');
  }
}

/** 只校验不保存：body 携带 graph 时校验之，否则读取工作流当前版本图 */
export function validateFlowGraph(
  db: DatabaseInstance,
  id: string,
  body?: unknown,
): { ok: boolean; diagnostics: FlowDiagnostic[] } {
  let graph: FlowGraph;
  if (body && typeof body === 'object' && 'graph' in body) {
    graph = flowGraphSchema.parse((body as { graph: unknown }).graph);
  } else {
    const current = createWorkflowRepository(db).getCurrentVersion(id)?.graph;
    if (!current) {
      return {
        ok: false,
        diagnostics: [
          { severity: 'error', code: 'flow/no-version', message: '工作流还没有已保存的图' },
        ],
      };
    }
    graph = current;
  }
  const result = compileFlow(graph);
  return { ok: result.ok, diagnostics: result.diagnostics };
}

export function listFlowVersions(db: DatabaseInstance, id: string) {
  const repo = createWorkflowRepository(db);
  const wf = repo.getWorkflow(id);
  if (!wf) throw ApiError.notFound('工作流', id);
  return repo
    .listVersions(id)
    .map((version) => ({ ...version, production: version.version === wf.publishedVersion }));
}

/** 当前版本（无版本返回 null；公开调用/端点入口用于判断是否已发布图） */
export function getCurrentFlowVersion(db: DatabaseInstance, id: string) {
  return createWorkflowRepository(db).getCurrentVersion(id);
}

/** 保存图为新版本：保留 v7.55 agent 节点显式知识库写入硬校验（与助手/项目一致文案） */
export function saveFlowVersion(db: DatabaseInstance, id: string, body: WorkflowVersionCreateInput) {
  const repo = createWorkflowRepository(db);
  if (!repo.getWorkflow(id)) throw ApiError.notFound('工作流', id);
  const knowledgeBases = createKnowledgeRepository(db);
  for (const node of body.graph.nodes) {
    const config = (node as { config?: Record<string, unknown> }).config;
    const ids = config?.knowledgeBaseIds;
    if (!Array.isArray(ids)) continue;
    for (const kbId of ids) {
      if (typeof kbId === 'string' && kbId.trim() && !knowledgeBases.findById(kbId.trim())) {
        throw ApiError.validation(`绑定的知识库不存在：${kbId.trim()}`);
      }
    }
  }
  const version = repo.addVersion(id, body.graph);
  if (!version) throw new ApiError('INTERNAL_ERROR', '版本保存失败');
  return version;
}

export function compareFlowVersions(db: DatabaseInstance, id: string, from: number, to: number) {
  const repo = createWorkflowRepository(db);
  if (!repo.getWorkflow(id)) throw ApiError.notFound('工作流', id);
  const fromVersion = repo.getVersion(id, from);
  if (!fromVersion) throw new ApiError('FLOW_VERSION_NOT_FOUND', `工作流版本 ${from} 不存在`);
  const toVersion = repo.getVersion(id, to);
  if (!toVersion) throw new ApiError('FLOW_VERSION_NOT_FOUND', `工作流版本 ${to} 不存在`);
  return diffFlowGraphs(from, to, fromVersion.graph, toVersion.graph);
}

/** 端点管理面的工作流上下文（存在性 + 当前版本图），对应 GET/PUT /api/flows/:id/endpoint */
export function getFlowEndpointContext(
  db: DatabaseInstance,
  id: string,
): { workflow: WorkflowView; graph: FlowGraph | null } {
  const repo = createWorkflowRepository(db);
  const workflow = repo.getWorkflow(id);
  if (!workflow) throw ApiError.notFound('工作流', id);
  const version = repo.getCurrentVersion(id);
  return { workflow, graph: version?.graph ?? null };
}
