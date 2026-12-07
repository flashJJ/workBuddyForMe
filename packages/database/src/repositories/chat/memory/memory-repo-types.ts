import type {
  MemoryEvidence,
  MemoryKind,
  MemoryScope,
  MemorySource,
  MemoryStatus,
  MemoryVerificationStatus,
} from '@wbfm/shared/types';

/** v2.26 记忆写入字段（新增生命周期字段均可选，默认兼容旧调用） */
export interface MemoryAddFields {
  kind: MemoryKind;
  content: string;
  importance: number;
  sourceConversationId?: string | null;
  /** v2.6：提取来源助手消息 id（旧数据/手工为 null） */
  sourceMessageId?: string | null;
  status?: MemoryStatus;
  /** v2.26：作用域与归属助手 */
  scope?: MemoryScope;
  assistantId?: string | null;
  source?: MemorySource;
  pinned?: boolean;
  confidence?: number;
  subjectKey?: string | null;
  version?: number;
  validFrom?: string | null;
  ttlAt?: string | null;
  lastConfirmedAt?: string | null;
  /** v5.4：验证状态与证据（缺省 unverified / null） */
  verificationStatus?: MemoryVerificationStatus;
  evidence?: MemoryEvidence[] | null;
  verifiedAt?: string | null;
}

export interface MemoryUpdateFields {
  kind?: MemoryKind;
  content?: string;
  importance?: number;
  status?: MemoryStatus;
  /** 会议来源并入既有私有记忆时保留来源标记。 */
  source?: MemorySource;
  pinned?: boolean;
  confidence?: number;
  subjectKey?: string | null;
  version?: number;
  supersededBy?: string | null;
  validTo?: string | null;
  lastConfirmedAt?: string | null;
  verificationStatus?: MemoryVerificationStatus;
  evidence?: MemoryEvidence[] | null;
  verifiedAt?: string | null;
}

/**
 * 召回作用域过滤：global 全员可见；assistant 按助手；conversation 按来源会话。
 * v6.20：meetingMemberIds 存在时，会议共享记忆必须覆盖该启用成员集合；
 * 缺省时只要求 assistantId 本人在授权表中（普通单聊）。
 */
export interface MemoryScopeFilter {
  assistantId?: string | null;
  conversationId?: string | null;
  meetingMemberIds?: string[];
}

/** 精确作用域（冲突判定用：只在同一作用域内取代，避免跨助手污染） */
export interface MemoryExactScope {
  scope: MemoryScope;
  assistantId?: string | null;
  conversationId?: string | null;
  /** meeting 作用域自动去重时必须完全一致的接收者集合。 */
  recipientIds?: string[];
}

export interface MemoryListFilter {
  status?: MemoryStatus;
  kind?: MemoryKind;
  /** v5.4：按验证状态过滤 */
  verificationStatus?: MemoryVerificationStatus;
  /** 列表/管理页搜索（content LIKE） */
  search?: string;
  /** 创建时间下界（ISO 或 YYYY-MM-DD，含当日） */
  createdAfter?: string;
  /** 创建时间上界（ISO 或 YYYY-MM-DD，含当日） */
  createdBefore?: string;
  /** v2.26：按作用域过滤（主动搭话等轻量读取使用） */
  scope?: MemoryScopeFilter;
  limit?: number;
}

/** 作用域 SQL 片段：global、当前助手、当前会话及获授权的会议记忆。 */
export function applyScope(
  filter: MemoryScopeFilter | undefined,
  where: string[],
  params: Record<string, unknown>,
  alias = '',
): void {
  if (!filter) return;
  const col = (name: string) => (alias ? `${alias}.${name}` : name);
  const clauses = [`${col('scope')} = 'global'`];
  if (filter.assistantId) {
    clauses.push(`(${col('scope')} = 'assistant' AND ${col('assistant_id')} = @scopeAssistantId)`);
    params.scopeAssistantId = filter.assistantId;
  }
  if (filter.conversationId) {
    clauses.push(
      `(${col('scope')} = 'conversation' AND ${col('source_conversation_id')} = @scopeConversationId)`,
    );
    params.scopeConversationId = filter.conversationId;
  }
  if (filter.meetingMemberIds !== undefined) {
    const members = [...new Set(filter.meetingMemberIds)].filter(Boolean).sort();
    if (members.length === 0) {
      clauses.push('0 = 1');
    } else {
      const coverage = members.map((memberId, index) => {
        const key = `meetingMember${index}`;
        params[key] = memberId;
        return `EXISTS (
          SELECT 1 FROM meeting_memory_grants mg${index}
          WHERE mg${index}.memory_id = ${col('id')} AND mg${index}.assistant_id = @${key}
        )`;
      });
      clauses.push(`(${col('scope')} = 'meeting' AND ${coverage.join(' AND ')})`);
    }
  } else if (filter.assistantId) {
    clauses.push(`(${col('scope')} = 'meeting' AND EXISTS (
      SELECT 1 FROM meeting_memory_grants mg
      WHERE mg.memory_id = ${col('id')} AND mg.assistant_id = @scopeAssistantId
    ))`);
  }
  where.push(`(${clauses.join(' OR ')})`);
}

/** 同界写入：meeting 要求接收者集合完全相同，避免合并扩大可见范围。 */
export function applyExactScope(
  scope: MemoryExactScope,
  where: string[],
  params: Record<string, unknown>,
  alias = '',
): void {
  const col = (name: string) => (alias ? `${alias}.${name}` : name);
  where.push(`${col('scope')} = @exactScope`);
  params.exactScope = scope.scope;
  if (scope.scope === 'assistant') {
    where.push(`${col('assistant_id')} = @exactAssistantId`);
    params.exactAssistantId = scope.assistantId ?? null;
  } else if (scope.scope === 'conversation') {
    where.push(`${col('source_conversation_id')} = @exactConversationId`);
    params.exactConversationId = scope.conversationId ?? null;
  } else if (scope.scope === 'meeting') {
    const recipients = [...new Set(scope.recipientIds ?? [])].filter(Boolean).sort();
    if (recipients.length === 0) {
      where.push('0 = 1');
      return;
    }
    const values = recipients.map((id, index) => {
      const key = `exactRecipient${index}`;
      params[key] = id;
      return `@${key}`;
    });
    where.push(
      `(SELECT COUNT(*) FROM meeting_memory_grants eg
        WHERE eg.memory_id = ${col('id')}) = @exactRecipientCount`,
      `NOT EXISTS (
        SELECT 1 FROM meeting_memory_grants eg
        WHERE eg.memory_id = ${col('id')}
          AND eg.assistant_id NOT IN (${values.join(',')})
      )`,
    );
    params.exactRecipientCount = recipients.length;
  }
}

export function toNumberOrNull(value: string | null): number | null {
  return value === null ? null : Number(value);
}

/** YYYY-MM-DD 补全为 UTC 日界；完整 ISO 字符串原样返回 */
export function dayBoundary(value: string, end: boolean): string {
  return /^\d{4}-\d{2}-\d{2}$/.test(value)
    ? `${value}T${end ? '23:59:59.999Z' : '00:00:00.000Z'}`
    : value;
}
