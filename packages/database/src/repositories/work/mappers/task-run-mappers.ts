/** task_runs 行类型与视图映射（从 task-run-repo.ts 外提，守 260 行预警） */
import { createHash } from 'node:crypto';
import type {
  AgentPermissionMode,
  TaskRunStatus,
  TaskRunView,
  TaskStopReason,
} from '@wbfm/shared/schemas';
import { canonicalJson, DEFAULT_AGENT_PERMISSION_MODE } from '@wbfm/shared/schemas';

export interface TaskRunRow {
  id: string;
  /** v020 起可空（无会话入口） */
  conversation_id: string | null;
  assistant_id: string;
  goal: string;
  status: string;
  step_count: number;
  failure_count: number;
  max_steps: number;
  stop_reason: string | null;
  agent_run_id: string | null;
  /** v2.13 治理字段（旧库迁移后存在；稀疏测试库可能缺列） */
  permission_mode?: string | null;
  workspace_path?: string | null;
  policy_snapshot_json?: string | null;
  origin_scheduled_task_id?: string | null;
  created_at: string;
  updated_at: string;
  finished_at: string | null;
}

function policyHashFromSnapshot(snapshot?: string | null): string | null {
  if (!snapshot) return null;
  try {
    return createHash('sha256').update(canonicalJson(JSON.parse(snapshot))).digest('hex');
  } catch {
    return null;
  }
}

export function mapRun(row: TaskRunRow): TaskRunView {
  return {
    id: row.id,
    conversationId: row.conversation_id ?? '',
    assistantId: row.assistant_id,
    goal: row.goal,
    status: row.status as TaskRunStatus,
    stepCount: row.step_count,
    failureCount: row.failure_count,
    maxSteps: row.max_steps,
    stopReason: (row.stop_reason as TaskStopReason | null) ?? null,
    permissionMode:
      (row.permission_mode as AgentPermissionMode | null) ?? DEFAULT_AGENT_PERMISSION_MODE,
    workspacePath: row.workspace_path ?? null,
    originScheduledTaskId: row.origin_scheduled_task_id ?? null,
    policyHash: policyHashFromSnapshot(row.policy_snapshot_json),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    finishedAt: row.finished_at,
  };
}
