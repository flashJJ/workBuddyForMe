import type { AgentBudget, AgentHandoffPayload, AgentRole, AgentRunStatus } from '@wbfm/shared/schemas';

export interface AgentRunCreateFields {
  id?: string;
  conversationId?: string | null;
  flowRunId?: string | null;
  nodeExecutionId?: string | null;
  assistantId: string;
  goal: string;
  budget?: Partial<AgentBudget>;
  /** v4.7 P1：续跑来源运行（新 run 指回中断 run） */
  resumedFromRunId?: string | null;
}

export interface AgentHandoffAddFields {
  id?: string;
  runId: string;
  roundNo: number;
  fromRole: AgentRole;
  toRole: AgentRole | 'user';
  payload: AgentHandoffPayload;
}

export interface AgentRunTokenPatch {
  promptTokens?: number;
  completionTokens?: number;
}

export const TERMINAL_STATUSES: ReadonlySet<AgentRunStatus> = new Set([
  'done',
  'failed',
  'cancelled',
  'budget_exceeded',
]);
