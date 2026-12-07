import type { Timestamped } from './domain';
import type { MemoryDreamSummary, MemoryWorkspaceReviewAction } from './memory-workspace';

/**
 * v0.5 长期记忆类别：事实 / 偏好 / 事件；v2.0 新增 relationship（共同经历）；
 * v2.26 新增 constraint（过敏/忌口/明确禁止等硬约束）；v5.4 新增 rule（可复用规则/策略）。
 */
export const MEMORY_KINDS = [
  'fact',
  'preference',
  'event',
  'relationship',
  'constraint',
  'rule',
] as const;
export type MemoryKind = (typeof MEMORY_KINDS)[number];

/** v5.4：记忆验证状态——规则默认未验证，确认后才进入系统提示 */
export const MEMORY_VERIFICATION_STATUSES = ['unverified', 'confirmed', 'refuted'] as const;
export type MemoryVerificationStatus = (typeof MEMORY_VERIFICATION_STATUSES)[number];

/** active=参与召回；archived=软遗忘；superseded=被新版本取代（保留历史，不参与召回） */
export const MEMORY_STATUSES = ['active', 'archived', 'superseded'] as const;
export type MemoryStatus = (typeof MEMORY_STATUSES)[number];

/** v2.26：召回理由——语义 / 关键词 / 混合 / 置顶硬约束；v2.31 新增关系邻居 */
export const MEMORY_RECALL_REASONS = [
  'semantic',
  'keyword',
  'hybrid',
  'pinned',
  'neighbor',
] as const;
export type MemoryRecallReason = (typeof MEMORY_RECALL_REASONS)[number];

/** 记忆作用域——全局 / 助手级 / 会话级；v6.20 增加成员授权的会议级 */
export const MEMORY_SCOPES = ['global', 'assistant', 'conversation', 'meeting'] as const;
export type MemoryScope = (typeof MEMORY_SCOPES)[number];

/** v2.31：空闲整理结果摘要（写入 meta，设置页只读展示） */
export interface MemoryConsolidateSummary {
  at: string;
  scanned: number;
  archived: number;
  mergedSubjects: number;
  edgesRemoved: number;
}

/** v2.28：done 帧下发的约束写入提示（仅 id 与正文；撤销走归档） */
export interface MemoryNotice {
  id: string;
  content: string;
}

/** 写入来源——手工 / 回合后抽取 / 实时硬约束 / 摘要 / 旧数据 / 会议候选 */
export const MEMORY_SOURCES = [
  'manual',
  'extract',
  'realtime',
  'summary',
  'legacy',
  'dream',
  'meeting',
] as const;
export type MemorySource = (typeof MEMORY_SOURCES)[number];

/** 规则/记忆证据；v6.20 增加会议消息、结论与行动项。 */
export interface MemoryEvidence {
  type:
    | 'message'
    | 'document'
    | 'note'
    | 'meeting_message'
    | 'meeting_conclusion'
    | 'meeting_action_item';
  refId: string;
  excerpt?: string;
  /** 会议证据必填；普通聊天/文档证据不设置。 */
  meetingId?: string;
  seq?: number;
}

/** v2.26：长期记忆条目（含版本链与生命周期字段） */
export interface Memory extends Timestamped {
  /** 整型主键（同时作为 sqlite-vec rowid），对外以字符串传递 */
  id: string;
  kind: MemoryKind;
  content: string;
  /** 模型打分 0~1，越高越值得长期保留 */
  importance: number;
  /** 提取来源会话（可空：手工创建无来源） */
  sourceConversationId: string | null;
  /** v2.6：提取来源消息（旧记忆/摘要/手工为 null） */
  sourceMessageId: string | null;
  /** v2.6：被语义召回次数（每次命中 +1） */
  recallCount: number;
  status: MemoryStatus;
  lastAccessedAt: string | null;
  /** v2.26：作用域与归属助手（global 时 assistantId 为 null） */
  scope: MemoryScope;
  assistantId: string | null;
  /** v2.26：写入来源 */
  source: MemorySource;
  /** v2.26：置顶硬约束（召回不受相似度限制，不随时间降权） */
  pinned: boolean;
  /** v2.26：写入置信度 0~1 */
  confidence: number;
  /** v2.26：稳定主体键（如 allergy:peanut / residence:city），用于冲突判定 */
  subjectKey: string | null;
  /** v2.26：版本号，同一主体每次取代 +1 */
  version: number;
  /** v2.26：被哪条新记忆取代（仅 superseded 行有值） */
  supersededBy: string | null;
  /** v2.26：生效时间（双时态） */
  validFrom: string | null;
  /** v2.26：失效时间（被取代/过期时写入） */
  validTo: string | null;
  /** v2.26：TTL 到期时间（临时任务状态用，null=永久） */
  ttlAt: string | null;
  /** v2.26：最近一次被确认/再次提及的时间（recency 基准） */
  lastConfirmedAt: string | null;
  /** v5.4：验证状态（规则默认 unverified；其他类型仅记录） */
  verificationStatus: MemoryVerificationStatus;
  /** v5.4：规则证据 */
  evidence: MemoryEvidence[] | null;
  /** v5.4：最近一次确认/反驳时间 */
  verifiedAt: string | null;
}

/** v5.5：对话级待确认规则（只读候选，不改变验证状态） */
export interface MemoryRuleSuggestion {
  id: string;
  content: string;
  confidence: number;
  evidence: MemoryEvidence[];
}

/** v5.5：对话级待处理复核（只含 T1；T2 不进对话卡片） */
export interface MemoryReviewNotice {
  id: string;
  action: MemoryWorkspaceReviewAction;
  path: string | null;
  summary: string;
}

/** v5.5：对话级待确认候选集合（assistantId 由会话归属推导） */
export interface PendingMemoryConfirmations {
  assistantId: string;
  rules: MemoryRuleSuggestion[];
  reviews: MemoryReviewNotice[];
}

/** v5.5：同 subjectKey 的版本链条目（只读） */
export interface MemoryChainEntry {
  id: string;
  version: number;
  content: string;
  status: MemoryStatus;
  validFrom: string | null;
  validTo: string | null;
  supersededBy: string | null;
  createdAt: string;
}

/** v5.5：变更追溯条目（记忆审计 + 工作区审计归一化） */
export interface MemoryChangeEntry {
  source: 'memory' | 'workspace';
  at: string;
  actor: string;
  action: string;
  summary: string;
  memoryId?: string;
  path?: string;
  conversationId?: string;
  messageId?: string;
  reviewId?: string;
  version?: number;
}

/**
 * v2.26 P1 上下文分层压缩的领域类型：
 * - ConversationFact：从已折叠对话抽取的结构化事实/决策/未决问题；
 * - TaskCheckpoint：任务执行中的工作记忆快照（带 TTL，完成/超时归档）。
 */

/** 事实类别：客观事实 / 已做决策 / 未决问题 */
export const CONVERSATION_FACT_KINDS = ['fact', 'decision', 'open_loop'] as const;
export type ConversationFactKind = (typeof CONVERSATION_FACT_KINDS)[number];

export interface ConversationFact extends Timestamped {
  id: string;
  conversationId: string;
  kind: ConversationFactKind;
  /** 稳定键：模型给出的主体键，或决策/未决问题的内容指纹 */
  key: string;
  value: string;
  /** 可选单位（元、天、kg 等），无单位时为 null */
  unit: string | null;
  /** 事实生效时间（原文出现的时间点，缺失为 null） */
  validFrom: string | null;
  /** 来源消息 id 列表 */
  sourceMessageIds: string[];
  /** 内容校验和：相同则跳过写入 */
  checksum: string;
}

/** 工作记忆状态：活跃 / 任务完成 / 超时过期 / 手动归档 */
export const TASK_CHECKPOINT_STATUSES = ['active', 'done', 'expired', 'archived'] as const;
export type TaskCheckpointStatus = (typeof TASK_CHECKPOINT_STATUSES)[number];

/** 检查点待办状态与 WorkStepStatus 同源（不反向依赖 schemas） */
export type TaskCheckpointTodoStatus = 'pending' | 'running' | 'done' | 'skipped' | 'blocked';

export interface TaskCheckpointTodo {
  title: string;
  status: TaskCheckpointTodoStatus;
}

export interface TaskCheckpoint extends Timestamped {
  id: string;
  conversationId: string;
  /** 关联的 task_run（普通对话为 null） */
  taskRunId: string | null;
  status: TaskCheckpointStatus;
  goal: string | null;
  plan: string | null;
  todos: TaskCheckpointTodo[];
  /** 最近一次工具结果的短摘要 */
  lastToolSummary: string | null;
  nextStep: string | null;
  /** 到期时间（ISO），null=不过期 */
  expiresAt: string | null;
}

/** v2.28：记忆审计条目（统计卡「最近审计」轻量展示） */
export interface MemoryAuditEntry {
  id: number;
  action: string;
  actor: string;
  createdAt: string;
}

/** v2.26 P2 线上计数：零召回率 / superseded 比例 / 用户纠正次数（管理页与诊断使用） */
export interface MemoryLifecycleStats {
  total: number;
  active: number;
  archived: number;
  /** 被新版本取代的条数 */
  superseded: number;
  /** superseded / total（0~1，空库为 0） */
  supersededRatio: number;
  /** 累计召回次数（按回合计） */
  recallTotal: number;
  /** 零召回次数 / recallTotal（0~1，无召回记录为 0） */
  zeroRecallRate: number;
  /** 用户主动纠正（编辑/归档/恢复/删除）的审计条数 */
  userCorrections: number;
  /** v2.28：最近 5 条审计（可选，旧客户端忽略） */
  recentEvents?: MemoryAuditEntry[];
  /** v2.28：最近一次审计轮转时间（ISO；尚未轮转为 null） */
  lastRollupAt?: string | null;
  /** v2.31：关系边总数 */
  edgeTotal?: number;
  /** v2.31：累计邻居召回条数 */
  neighborRecallTotal?: number;
  /** v2.31：最近一次空闲整理摘要（尚未整理为 null） */
  lastConsolidate?: MemoryConsolidateSummary | null;
  /** v4.21：当前生效的固定记忆数 */
  pinnedActive?: number;
  /** v4.21：用户降权动作累计（在线 + 轮转聚合） */
  downweightedTotal?: number;
  /** v4.21：用户合并动作累计（在线 + 轮转聚合） */
  mergedTotal?: number;
  /** v5.3：工作区文件数 */
  workspaceFiles?: number;
  /** v5.3：工作区当前正文总体积 */
  workspaceBytes?: number;
  /** v5.3：工作区版本总数 */
  workspaceRevisions?: number;
  /** v5.3：待复核条数 */
  workspacePendingReviews?: number;
  /** v5.3：自动通过次数 */
  workspaceAutoApproved?: number;
  /** v5.3：撤销次数 */
  workspaceRolledBack?: number;
  /** v5.3：工作区召回总轮次 / 命中轮次 */
  workspaceRecallTotal?: number;
  workspaceRecallHit?: number;
  /** v5.3：最近一次 dreaming 汇总 */
  lastDream?: MemoryDreamSummary | null;
  /** v5.4：规则总数 / 已验证数 / 验证率 */
  ruleTotal?: number;
  ruleVerified?: number;
  ruleVerificationRate?: number;
}
