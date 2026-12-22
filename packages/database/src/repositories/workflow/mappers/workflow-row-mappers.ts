import type { FlowGraph } from '@wbfm/shared/schemas';
import type { FlowStatus, WorkflowVersionView, WorkflowView } from '@wbfm/shared/types';

/** 工作流仓储行与视图映射（从 workflow-repo 拆出守行数门禁） */

export interface WorkflowRow {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  status: string;
  current_version: number;
  /** v2.14：生产运行版本（NULL=未设置，运行时回退 current_version） */
  published_version: number | null;
  created_at: string;
  updated_at: string;
  origin_capability_id: string | null;
}

export interface WorkflowVersionRow {
  id: string;
  workflow_id: string;
  version: number;
  graph_json: string;
  published_at: string | null;
  created_at: string;
}

export function mapWorkflow(row: WorkflowRow): WorkflowView {
  return {
    id: row.id,
    name: row.name,
    description: row.description,
    icon: row.icon,
    color: row.color,
    status: row.status as FlowStatus,
    currentVersion: row.current_version,
    publishedVersion: row.published_version ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    originCapabilityId: row.origin_capability_id ?? null,
  };
}

export function mapVersion(row: WorkflowVersionRow): WorkflowVersionView {
  let graph: FlowGraph;
  try {
    graph = JSON.parse(row.graph_json) as FlowGraph;
  } catch {
    // 历史脏数据防御：图损坏时退回空图（详情页可重新保存修复）
    graph = { nodes: [], edges: [] };
  }
  return {
    id: row.id,
    workflowId: row.workflow_id,
    version: row.version,
    graph,
    publishedAt: row.published_at,
    createdAt: row.created_at,
  };
}
