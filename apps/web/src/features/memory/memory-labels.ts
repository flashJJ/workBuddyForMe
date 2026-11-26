import type { Language } from '@wbfm/shared/constants';
import type { MemoryKind, MemoryRecallReason, MemoryStatus, MemoryVerificationStatus } from '@wbfm/shared/types';
import type { MessageKey } from '@wbfm/shared/i18n';
import { formatDateTime, formatPercent } from '@/lib/i18n/intl';

/** 长期记忆展示文案键与徽标配色集中管理（文案在渲染处 t() 解析） */

export const MEMORY_KIND_OPTIONS: Array<{ value: MemoryKind; labelKey: MessageKey }> = [
  { value: 'fact', labelKey: 'memory.kind.fact' },
  { value: 'preference', labelKey: 'memory.kind.preference' },
  { value: 'event', labelKey: 'memory.kind.event' },
  { value: 'relationship', labelKey: 'memory.kind.relationship' },
  { value: 'constraint', labelKey: 'memory.kind.constraint' },
  { value: 'rule', labelKey: 'memory.kind.rule' },
];

export const MEMORY_KIND_LABELS: Record<MemoryKind, MessageKey> = {
  fact: 'memory.kind.fact',
  preference: 'memory.kind.preference',
  event: 'memory.kind.event',
  relationship: 'memory.kind.relationship',
  constraint: 'memory.kind.constraint',
  rule: 'memory.kind.rule',
};

export const MEMORY_STATUS_LABELS: Record<MemoryStatus, MessageKey> = {
  active: 'memory.status.active',
  archived: 'memory.status.archived',
  superseded: 'memory.status.superseded',
};

/** v5.4：规则验证徽标（只有 rule 展示） */
export const MEMORY_VERIFICATION_OPTIONS: Array<{
  value: MemoryVerificationStatus;
  labelKey: MessageKey;
}> = [
  { value: 'unverified', labelKey: 'memory.verification.unverified' },
  { value: 'confirmed', labelKey: 'memory.verification.confirmed' },
  { value: 'refuted', labelKey: 'memory.verification.refuted' },
];

export const MEMORY_VERIFICATION_LABELS: Record<MemoryVerificationStatus, MessageKey> = {
  unverified: 'memory.verification.unverified',
  confirmed: 'memory.verification.confirmed',
  refuted: 'memory.verification.refuted',
};

export const MEMORY_VERIFICATION_BADGE: Record<
  MemoryVerificationStatus,
  'success' | 'outline' | 'danger'
> = {
  unverified: 'outline',
  confirmed: 'success',
  refuted: 'danger',
};

export const MEMORY_KIND_BADGE: Record<MemoryKind, 'default' | 'success' | 'warning'> = {
  fact: 'default',
  preference: 'success',
  event: 'warning',
  relationship: 'success',
  constraint: 'warning',
  rule: 'success',
};

export const MEMORY_RECALL_REASON_LABELS: Record<MemoryRecallReason, MessageKey> = {
  semantic: 'memory.recallReason.semantic',
  keyword: 'memory.recallReason.keyword',
  hybrid: 'memory.recallReason.hybrid',
  pinned: 'memory.recallReason.pinned',
  neighbor: 'memory.recallReason.neighbor',
};

/** v2.28：审计动作与操作者文案键（未知动作降级为「其他」） */
const MEMORY_AUDIT_ACTIONS: Record<string, MessageKey> = {
  create: 'memory.stats.action.create',
  merge: 'memory.stats.action.merge',
  update: 'memory.stats.action.update',
  supersede: 'memory.stats.action.supersede',
  archive: 'memory.stats.action.archive',
  restore: 'memory.stats.action.restore',
  delete: 'memory.stats.action.delete',
  confirm: 'memory.stats.action.confirm',
  refute: 'memory.stats.action.refute',
  pin: 'memory.pin',
  unpin: 'memory.unpin',
  upweight: 'memory.upweight',
  downweight: 'memory.downweight',
};

export function memoryAuditActionKey(action: string): MessageKey {
  return MEMORY_AUDIT_ACTIONS[action] ?? 'memory.stats.action.other';
}

export function memoryAuditActorKey(actor: string): MessageKey {
  return actor === 'user' ? 'memory.stats.actor.user' : 'memory.stats.actor.system';
}

/** 统计卡比例统一格式化（后端返回 0~1，前端只格式化不重算） */
export function formatStatsPercent(ratio: number, locale: Language): string {
  return formatPercent(ratio, locale, { maximumFractionDigits: 1 });
}

export function formatMemoryDate(iso: string | null, locale: Language): string {
  if (!iso) return '—';
  return formatDateTime(iso, locale);
}

/** v2.6：召回相关度分档（只展示高/中/低，不展示伪精确百分比） */
export function recallLevelKey(score: number): MessageKey {
  if (score >= 0.7) return 'memory.recallLevel.high';
  if (score >= 0.55) return 'memory.recallLevel.medium';
  return 'memory.recallLevel.low';
}

/** v2.6：来源会话/消息跳转地址（无来源返回 null） */
export function memorySourceHref(memory: {
  sourceConversationId: string | null;
  sourceMessageId: string | null;
}): string | null {
  if (!memory.sourceConversationId) return null;
  const params = new URLSearchParams({ conversation: memory.sourceConversationId });
  if (memory.sourceMessageId) params.set('message', memory.sourceMessageId);
  return `/chat?${params.toString()}`;
}
