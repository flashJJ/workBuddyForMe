import { createTaskRunRepository, type DatabaseInstance } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { TASK_MAX_STEPS } from '@wbfm/shared/constants';
import type { AgentPolicy, TaskCreateInput } from '@wbfm/shared/schemas';

/**
 * v7.70 ARC-04 第三批：任务运行请求（POST /api/tasks）与查询（GET /api/tasks*）自路由下沉。
 * 工作目录由路由先用 governance.resolveWorkspacePath 校验归一后传入（避免 services → governance 新域边）。
 */
export interface TaskRunRequestContext {
  db: DatabaseInstance;
  conversations: { get(id: string): { assistantId: string } };
  assistants: { get(id: string): unknown };
  settings: { get(): { agentPolicy?: AgentPolicy } };
}

export function listTaskRuns(db: DatabaseInstance, conversationId?: string) {
  const repo = createTaskRunRepository(db);
  return conversationId ? repo.listRunsByConversation(conversationId) : repo.listAllRuns();
}

export function createTaskRunFromRequest(
  context: TaskRunRequestContext,
  input: TaskCreateInput,
  workspacePath: string | null,
) {
  // 校验会话 + 助手存在（会话服务 notFound 自动抛 404）
  const conversation = context.conversations.get(input.conversationId);
  context.assistants.get(conversation.assistantId);
  const policy = context.settings.get().agentPolicy!;
  const permissionMode = input.permissionMode ?? policy.defaultMode;
  if (permissionMode === 'full_access' && input.acknowledgeFullAccess !== true) {
    throw ApiError.validation('完全放行需要显式确认', { code: 'FULL_ACCESS_UNCONFIRMED' });
  }
  const maxSteps = Math.min(input.maxSteps ?? TASK_MAX_STEPS, policy.limits.maxSteps);
  return createTaskRunRepository(context.db).createRun({
    conversationId: input.conversationId,
    assistantId: conversation.assistantId,
    goal: input.goal,
    maxSteps,
    permissionMode,
    workspacePath,
    policySnapshotJson: JSON.stringify(policy),
  });
}

export function getTaskRunDetail(db: DatabaseInstance, runId: string) {
  const repo = createTaskRunRepository(db);
  const run = repo.getRun(runId);
  if (!run) throw ApiError.notFound('任务', runId);
  return { run, steps: repo.listSteps(runId) };
}

export function getTaskRunOrNull(db: DatabaseInstance, runId: string) {
  return createTaskRunRepository(db).getRun(runId);
}

export function getTaskRunOrThrow(db: DatabaseInstance, runId: string) {
  const run = getTaskRunOrNull(db, runId);
  if (!run) throw ApiError.notFound('任务', runId);
  return run;
}

export function listTaskRunSteps(db: DatabaseInstance, runId: string) {
  return createTaskRunRepository(db).listSteps(runId);
}
