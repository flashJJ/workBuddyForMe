/**
 * Flow Studio 工作流视图模型与触发/状态枚举（从 types/flow.ts 拆出以控行数）。
 * flow.ts 继续 re-export，公开面不变。
 */
import type { FlowRunError } from '../flow-reliability';

export const FLOW_STATUSES = ['draft', 'published', 'disabled'] as const;
export type FlowStatus = (typeof FLOW_STATUSES)[number];

export const FLOW_RUN_STATUSES = [
  'queued',
  'running',
  'waiting_human',
  'succeeded',
  'failed',
  'cancelled',
  /** v0.9：进程重启时在途运行（running/waiting_human）无执行者，收敛为该终态 */
  'interrupted',
] as const;
export type FlowRunStatus = (typeof FLOW_RUN_STATUSES)[number];

/** 终态：不会再发生状态迁移 */
export const FLOW_RUN_TERMINAL_STATUSES: ReadonlyArray<FlowRunStatus> = ['succeeded', 'failed', 'cancelled', 'interrupted'];

/** 可重跑的终态（失败/取消/中断；成功运行也可手动再跑但走新建对话或 API） */
export const FLOW_RUN_RESUMABLE_STATUSES: ReadonlyArray<FlowRunStatus> = ['failed', 'cancelled', 'interrupted'];

export const FLOW_NODE_EXEC_STATUSES = [
  'running',
  'succeeded',
  'failed',
  'skipped',
  'waiting_human',
] as const;
export type FlowNodeExecStatus = (typeof FLOW_NODE_EXEC_STATUSES)[number];

/** 运行触发方式：manual/chat 有人在场；api/mcp/schedule/webhook/file 为无人值守触发 */
export const FLOW_TRIGGERS = ['manual', 'chat', 'api', 'mcp', 'schedule', 'webhook', 'file'] as const;
export type FlowTrigger = (typeof FLOW_TRIGGERS)[number];

/** 工作流视图（列表/详情） */
export interface WorkflowView {
  id: string;
  name: string;
  description: string;
  icon: string;
  color: string;
  status: FlowStatus;
  /** 当前版本号（最近保存的草稿；0=尚无保存的图） */
  currentVersion: number;
  /** v2.14：生产运行版本（null=尚未设置，运行时回退 currentVersion） */
  publishedVersion: number | null;
  createdAt: string;
  updatedAt: string;
  /** 详情接口附带：最近一次成功运行时间（列表卡片用，无运行记录为 null） */
  lastRunAt?: string | null;
  /** v2.11：来源能力包 id（用户自建为 null；包卸载后保留禁用行时用于标注） */
  originCapabilityId?: string | null;
}

/** 工作流版本视图（图快照） */
export interface WorkflowVersionView {
  id: string;
  workflowId: string;
  version: number;
  /** FlowGraph 已反序列化 */
  graph: import('../../schemas/flow/flow').FlowGraph;
  publishedAt: string | null;
  createdAt: string;
  /** v2.14：版本列表接口附带，是否为当前生产版本 */
  production?: boolean;
}

/** 一次工作流运行 */
export interface WorkflowRunView {
  id: string;
  workflowId: string;
  /** 运行时固定的版本号（发布后改草稿不影响在途运行） */
  version: number;
  trigger: FlowTrigger;
  status: FlowRunStatus;
  /** start 节点入参（反序列化） */
  input: Record<string, unknown> | null;
  /** end 节点最终输出（反序列化） */
  output: unknown;
  error: FlowRunError | null;
  /** chat 触发时关联的会话，其余触发为 null */
  conversationId: string | null;
  /** 当前挂起的人工节点 id（waiting_human 时非空） */
  waitNodeId: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  createdAt: string;
  /** v0.9：API/MCP 触发来源端点 id（manual/chat 为 null） */
  endpointId: string | null;
  /** v0.9：重放运行关联的原始运行 id（整体/节点重跑时非空） */
  parentRunId: string | null;
  /** v0.9：从某节点重放时的起点节点 id（整体重跑为 null） */
  resumedFromNode: string | null;
  /** v0.9：中断原因（当前仅 process_restart） */
  interruptReason: string | null;
  /** v5.0：运行图快照哈希（旧行/null 表示无快照） */
  graphHash: string | null;
  /** v5.0：批量重放批次 id */
  replayBatchId: string | null;
}

/** v4.26 定时触发配置（一个流程至多 5 条） */
export const FLOW_SCHEDULE_LAST_STATUSES = ['created', 'skipped_busy', 'error', 'disabled'] as const;
export type FlowScheduleLastStatus = (typeof FLOW_SCHEDULE_LAST_STATUSES)[number];

export interface FlowScheduleView {
  id: string;
  workflowId: string;
  /** 用户可读名称；空串时 UI 显示 cron */
  name: string;
  cron: string;
  /** IANA 时区，如 Asia/Shanghai */
  timezone: string;
  enabled: boolean;
  /** 调度触发时传给 start 节点的入参（不含 scheduledAt / scheduleId） */
  input: Record<string, unknown> | null;
  /** 下次执行时间（ISO） */
  nextRunAt: string;
  lastRunAt: string | null;
  lastRunId: string | null;
  lastStatus: FlowScheduleLastStatus | null;
  /** v5.0：累计错过次数 */
  missedCount: number;
  /** v5.0：最近一次发现错过的时间 */
  lastMissedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/* ──────────────────────── v0.9 服务化（端点/策略） ──────────────────────── */

export const FLOW_ENDPOINT_STATUSES = ['enabled', 'disabled'] as const;
export type FlowEndpointStatus = (typeof FLOW_ENDPOINT_STATUSES)[number];

/** 无人值守（API/MCP）触发下 write/danger 工具节点的授权策略 */
export const FLOW_UNATTENDED_POLICY_MODES = ['deny_all', 'allowlist'] as const;
export type FlowUnattendedPolicyMode = (typeof FLOW_UNATTENDED_POLICY_MODES)[number];

export type FlowUnattendedPolicy =
  | { mode: 'deny_all' }
  | { mode: 'allowlist'; allowed: string[] };

/** 工作流对外暴露端点（v1 一流程一端点） */
export interface WorkflowEndpointView {
  id: string;
  workflowId: string;
  /** 密钥可展示短头（明文不落库、不返回） */
  keyPrefix: string;
  httpEnabled: boolean;
  mcpEnabled: boolean;
  /** 同步调用等待上限（毫秒），超时转异步 */
  syncTimeoutMs: number;
  /** 每分钟每密钥调用上限 */
  rateLimitPerMin: number;
  policy: FlowUnattendedPolicy;
  /** 新版本含危险操作节点时，调用前需重新确认策略 */
  policyRevalidationRequired: boolean;
  status: FlowEndpointStatus;
  lastUsedAt: string | null;
  createdAt: string;
  updatedAt: string;
}

/** 端点创建/重置密钥时一次性返回的完整信息（明文密钥仅此一次出现） */
export interface WorkflowEndpointSecretView extends WorkflowEndpointView {
  /** 完整明文密钥，创建/重置时返回一次 */
  key: string;
}

/** 单个节点的执行记录（试运行时间线数据源） */
export interface NodeExecutionView {
  id: string;
  runId: string;
  nodeId: string;
  status: FlowNodeExecStatus;
  /** 引用解析后的实际入参（反序列化） */
  inputs: unknown;
  /** 节点输出（反序列化） */
  outputs: unknown;
  error: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number;
}

/** 图校验诊断（API/引擎共用，UI 凭 nodeId/edgeId 定位） */
export const FLOW_DIAGNOSTIC_SEVERITIES = ['error', 'warning'] as const;
export type FlowDiagnosticSeverity = (typeof FLOW_DIAGNOSTIC_SEVERITIES)[number];

export interface FlowDiagnostic {
  severity: FlowDiagnosticSeverity;
  /** 稳定错误码（如 flow/cycle、flow/duplicate-node），便于前端做引导文案 */
  code: string;
  message: string;
  nodeId?: string;
  edgeId?: string;
}
