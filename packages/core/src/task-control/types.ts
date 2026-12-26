import type { TaskRunView } from '@wbfm/shared/schemas';
import type { DesktopMode } from '../desktop-mode';
import type { OwnershipLanguage, TaskOwnerContext } from '../task-ownership';
import type { TaskControlAction } from './intent';

/** v7.37 任务控制路由契约类型（外提以守 260 行预警） */

export type TaskControlChannel = 'chat' | 'voice' | 'api';

export type TaskControlResultCode =
  | 'executed'
  | 'clarify'
  | 'needs_confirm'
  | 'no_active'
  | 'duplicate'
  | 'failed';

export interface TaskControlRequest {
  conversationId: string;
  assistantId: string;
  text: string;
  /** 语音/文本来源 + 内容指纹；缺省按 channel + conversationId + 归一化文本派生 */
  requestId?: string;
  channel?: TaskControlChannel;
}

export interface TaskControlOutcome {
  handled: boolean;
  action?: TaskControlAction;
  result?: TaskControlResultCode;
  reply?: string;
  targetRunId?: string | null;
  /** v7.39：mode 动作的目标/当前模式 */
  mode?: DesktopMode;
}

export interface TaskControlRouter {
  handle(request: TaskControlRequest): TaskControlOutcome;
}

export const TASK_CONTROL_DEDUPE_TTL_MS = 30_000;
export const TASK_CONTROL_CONFIRM_TTL_MS = 60_000;

export interface DedupeEntry {
  conversationId: string;
  expiresAt: number;
  outcome: TaskControlOutcome;
}

export interface PendingCancel {
  runId: string;
  title: string;
  expiresAt: number;
}

export interface RouteContext {
  request: TaskControlRequest;
  ctx: TaskOwnerContext;
  owned: TaskRunView[];
  otherAssistantActiveCount: number;
  lang: OwnershipLanguage;
  now: number;
}
