import type {
  AgentBudget,
  AgentBudgetUsage,
  AgentPhase,
  AgentRole,
  AgentRunStatus,
  ExecutorOutcome,
  ReviewVerdict,
  ReviewVerdictPayload,
  SceneContextSnapshotPayload,
  SubtaskSpec,
} from '@wbfm/shared/schemas';
import type { SseEvent, SsePayloadMap } from '@wbfm/shared/api';

export type AgentStreamFrame =
  | SseEvent<'agent_phase'>
  | SseEvent<'agent_handoff'>
  | SseEvent<'agent_review'>
  | SseEvent<'agent_budget'>
  | SseEvent<'agent_tool_confirm'>
  | SseEvent<'agent_plan_preview'>
  | SseEvent<'context_scene_snapshot'>
  | SseEvent<'done'>
  | SseEvent<'error'>;

export interface AgentRoundState {
  /** 0 基轮次（与 roundNo/帧 round 对齐） */
  round: number;
  subtask: SubtaskSpec | null;
  outcome: ExecutorOutcome | null;
  review: ReviewVerdictPayload | null;
  /** 本轮最近阶段（泳道高亮；null=本轮已结束） */
  activePhase: AgentPhase | null;
}

export type AgentCardStatus = AgentRunStatus | 'connecting';

/** v2.27：一条角色交接（谁交给谁、时间、结论摘要），用于卡片内泳道时间线 */
export interface AgentHandoffEntry {
  round: number;
  seq: number;
  from: AgentRole;
  to: AgentRole | 'user';
  /** 服务端交接时间（ISO）；用于相邻交接计算耗时 */
  at: string;
  kind: 'subtask' | 'outcome' | 'verdict';
  /** 子任务标题 / 交付摘要 / 审查意见 */
  summary: string;
  verdict?: ReviewVerdict;
  /** v4.7 P2：该角色本次调用的 token 用量（旧数据缺省） */
  tokens?: number;
}

export interface AgentCardState {
  status: AgentCardStatus;
  rounds: AgentRoundState[];
  /** v2.27：交接时间线（按服务端 seq 追加，重放去重） */
  handoffs: AgentHandoffEntry[];
  activeRole: AgentRole | null;
  activePhase: AgentPhase | null;
  usage: AgentBudgetUsage | null;
  /** 预算上限（POST /api/agent/runs 返回的 run.budget；历史详情取 run.budget） */
  budget: AgentBudget | null;
  summary: string;
  errorMessage: string | null;
  /** 当前待授权工具（write/danger HITL）；null=无弹窗 */
  pendingConfirm: SsePayloadMap['agent_tool_confirm'] | null;
  /** v4.7 P1：待确认的计划预览（只读）；null=无待确认计划 */
  pendingPlan: SsePayloadMap['agent_plan_preview'] | null;
  /** v4.10：本次运行最近 24 条场景上下文快照（实时帧） */
  contextSnapshots: SceneContextSnapshotPayload[];
}

/** 消息/时间线上挂载协作卡的映射值 */
export interface AgentCardEntry {
  runId: string;
  state: AgentCardState;
}
