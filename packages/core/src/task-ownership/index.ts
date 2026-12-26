import type { TaskRunStatus, TaskRunView } from '@wbfm/shared/schemas';

/**
 * v7.37 任务所有权契约（候选 25）：
 * - 任务天然属于创建时的「会话 + 助手」，与形象/声线/模型等表现层无关；
 * - 当前上下文只按 conversationId + assistantId 判定归属，不迁移、不转交；
 * - 其他角色的活跃任务只暴露聚合计数，不暴露标题/目标/步骤。
 */

export type OwnershipLanguage = 'zh-CN' | 'en-US';

export type TaskOwnership = 'owned' | 'other_assistant' | 'other_conversation';

export interface TaskOwnerContext {
  conversationId: string;
  assistantId: string;
}

type OwnershipRun = Pick<TaskRunView, 'conversationId' | 'assistantId'>;
type StatusRun = OwnershipRun & { status: TaskRunStatus };

/** 任务归属判定：先判助手，再判会话；表现层字段不参与 */
export function classifyTaskOwnership(run: OwnershipRun, ctx: TaskOwnerContext): TaskOwnership {
  if (run.assistantId !== ctx.assistantId) return 'other_assistant';
  if (run.conversationId !== ctx.conversationId) return 'other_conversation';
  return 'owned';
}

/** 活跃任务状态（与任务运行器活跃/非终态口径一致） */
export function isActiveTaskStatus(status: TaskRunStatus): boolean {
  return status === 'queued' || status === 'running' || status === 'paused';
}

/** 只保留当前会话 + 当前助手拥有的运行 */
export function selectOwnedRuns<T extends OwnershipRun>(runs: readonly T[], ctx: TaskOwnerContext): T[] {
  return runs.filter((run) => classifyTaskOwnership(run, ctx) === 'owned');
}

/** 其他角色的活跃任务计数（只读聚合，不含详情） */
export function countOtherAssistantActive(runs: readonly StatusRun[], ctx: TaskOwnerContext): number {
  return runs.filter(
    (run) => run.assistantId !== ctx.assistantId && isActiveTaskStatus(run.status),
  ).length;
}

/** 当前角色无活跃任务时的固定解释（有其他角色活跃只给计数） */
export function buildNoOwnedTaskReply(input: {
  otherAssistantActiveCount: number;
  lang: OwnershipLanguage;
}): string {
  if (input.lang === 'en-US') {
    return input.otherAssistantActiveCount > 0
      ? `No active task belongs to the current assistant. ${input.otherAssistantActiveCount} task(s) are running under another assistant — switch back to that assistant to view or control them.`
      : 'There are no active tasks right now.';
  }
  return input.otherAssistantActiveCount > 0
    ? `当前角色名下没有进行中的任务；其他角色有 ${input.otherAssistantActiveCount} 个任务正在运行，切回对应角色可查看或控制。`
    : '当前没有进行中的任务。';
}

/** 跨归属单任务控制被拒时的可读原因 */
export function buildOwnershipRejectionReply(
  ownership: Exclude<TaskOwnership, 'owned'>,
  lang: OwnershipLanguage,
): string {
  if (lang === 'en-US') {
    return ownership === 'other_assistant'
      ? 'This task belongs to another assistant and cannot be controlled from the current assistant. Switch back to its owner first.'
      : 'This task belongs to another conversation and cannot be controlled from here. Please operate it in its original conversation.';
  }
  return ownership === 'other_assistant'
    ? '这项任务属于其他角色，当前角色不能控制它；请切回所属角色后再操作。'
    : '这项任务属于其他会话，当前会话不能控制它；请在原会话中操作。';
}
