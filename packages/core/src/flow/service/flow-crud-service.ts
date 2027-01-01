import {
  createWorkflowRepository,
  type DatabaseInstance,
  type WorkflowUpdateFields,
} from '@wbfm/database';
import type { FlowGraph } from '@wbfm/shared/schemas';
import { ApiError } from '@wbfm/shared/errors';
import type { WorkflowView } from '@wbfm/shared/types';

/**
 * v7.70 ARC-04：工作流详情 / 元信息更新 / 删除从 HTTP 路由下沉到 core。
 * 路由只保留参数解析与触发器运行时通知（watcher.reconcile 属 web 装配）。
 */
export interface WorkflowDetail {
  workflow: WorkflowView;
  graph: FlowGraph | null;
  version: number;
}

export function getWorkflowDetail(db: DatabaseInstance, id: string): WorkflowDetail {
  const repo = createWorkflowRepository(db);
  const workflow = repo.getWorkflow(id);
  if (!workflow) throw ApiError.notFound('工作流', id);
  const version = repo.getCurrentVersion(id);
  return { workflow, graph: version?.graph ?? null, version: version?.version ?? 0 };
}

export function updateWorkflowMeta(
  db: DatabaseInstance,
  id: string,
  patch: WorkflowUpdateFields,
): WorkflowView {
  const workflow = createWorkflowRepository(db).updateWorkflow(id, patch);
  if (!workflow) throw ApiError.notFound('工作流', id);
  return workflow;
}

/** 删除工作流（级联清理由外键/仓储负责）；返回体保持原路由 `{ id }` 契约 */
export function removeWorkflow(db: DatabaseInstance, id: string): { id: string } {
  createWorkflowRepository(db).deleteWorkflow(id);
  return { id };
}
