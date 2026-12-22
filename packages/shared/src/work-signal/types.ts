/** v2.7 工作信号类型与常量（从 work-signal.ts 拆出守行数门禁） */

export const WORK_SOURCES = ['task', 'flow', 'agent', 'chat', 'meeting', 'subagent'] as const;
export type WorkSource = (typeof WORK_SOURCES)[number];

export const WORK_OUTCOMES = [
  'queued',
  'running',
  'waiting',
  'succeeded',
  'failed',
  'cancelled',
  'interrupted',
  'budget_exceeded',
] as const;
export type WorkOutcome = (typeof WORK_OUTCOMES)[number];

export const WORK_ATTENTIONS = ['none', 'approval', 'input'] as const;
export type WorkAttention = (typeof WORK_ATTENTIONS)[number];

export const WORK_ACTIVITIES = [
  'idle',
  'thinking',
  'searching',
  'reading',
  'writing',
  'executing',
  'verifying',
  'meeting',
  'speaking',
] as const;
export type WorkActivity = (typeof WORK_ACTIVITIES)[number];

export const APPROVAL_SOURCES = ['tool', 'flow', 'desktop', 'subagent'] as const;
export type ApprovalSource = (typeof APPROVAL_SOURCES)[number];

export interface WorkSignal {
  /** `${source}:${runId}` */
  key: string;
  source: WorkSource;
  runId: string;
  title: string;
  outcome: WorkOutcome;
  attention: WorkAttention;
  activity: WorkActivity;
  stepLabel: string | null;
  completedSteps: number;
  totalSteps: number | null;
  startedAt: string;
  updatedAt: string;
  endedAt: string | null;
  errorReason: string | null;
  deepLink: string;
}

export interface WorkApproval {
  id: string;
  source: ApprovalSource;
  title: string;
  tool: string | null;
  permission: 'read' | 'write' | 'danger' | null;
  argsSummary: string | null;
  /** v2.13：审批绑定摘要（目录 / 目标窗口 / 策略来源，不含完整参数） */
  bindingSummary?: string | null;
  /** v2.13：策略决策来源，如 MODE_ASK / POLICY_DENY */
  policyReason?: string | null;
  /** v7.10 Task 2：动作摘要（做什么 + action/mode/风险） */
  actionSummary?: string | null;
  /** v7.10 Task 2：目标摘要（targetId/generation 或窗口/应用） */
  targetSummary?: string | null;
  /** v7.10 Task 2：影响范围（路径/Origin/窗口/坐标） */
  scopeSummary?: string | null;
  /** v7.10 Task 2：不可撤回提示（桌面写/高危动作） */
  irreversibleHint?: string | null;
  runId: string | null;
  conversationId: string | null;
  createdAt: string;
  expiresAt: string | null;
  deepLink: string;
}

export interface WorkSignalSnapshot {
  seq: number;
  generatedAt: string;
  signals: WorkSignal[];
  approvals: WorkApproval[];
}

export type PetWorkBase =
  | 'idle'
  | 'thinking'
  | 'working'
  | 'waiting'
  | 'success'
  | 'error'
  | 'disconnected';

export interface PetWorkView {
  base: PetWorkBase;
  primary: WorkSignal | null;
  runningCount: number;
  approvalCount: number;
  /** 完成/错误只做一次性脉冲，不改变基础态 */
  pulse: 'success' | 'error' | null;
  headline: string;
}
