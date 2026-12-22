/**
 * 记忆基础枚举与证据类型（从 types/memory.ts 拆出以控行数）。
 * memory.ts 继续 re-export，公开面不变。
 */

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
