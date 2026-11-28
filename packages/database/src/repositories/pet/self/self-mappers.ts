import type {
  SelfDate,
  SelfDesire,
  SelfEvent,
  SelfMemory,
  SelfProfile,
  SelfReflection,
  SelfStrategy,
} from '@wbfm/shared/types';

/** v5.8 自我体系行映射：SQLite snake_case → 领域 camelCase（JSON 列安全解析）。 */

function parseList(value: string | null): string[] {
  if (!value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed) ? parsed.filter((item): item is string => typeof item === 'string') : [];
  } catch {
    return [];
  }
}

export interface SelfProfileRow {
  id: number;
  self_key: string;
  display_name: string;
  self_reference: string | null;
  origin: string | null;
  narrative: string;
  narrative_version: number;
  traits_json: string;
  likes_json: string;
  dislikes_json: string;
  boundaries_json: string;
  status: string;
  origin_story_at: string | null;
  last_reflected_at: string | null;
  created_at: string;
  updated_at: string;
}

export function mapSelfProfile(row: SelfProfileRow): SelfProfile {
  return {
    id: String(row.id),
    selfKey: row.self_key,
    displayName: row.display_name,
    selfReference: row.self_reference,
    origin: row.origin,
    narrative: row.narrative,
    narrativeVersion: row.narrative_version,
    traits: parseList(row.traits_json),
    likes: parseList(row.likes_json),
    dislikes: parseList(row.dislikes_json),
    boundaries: parseList(row.boundaries_json),
    status: row.status as SelfProfile['status'],
    originStoryAt: row.origin_story_at,
    lastReflectedAt: row.last_reflected_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface SelfMemoryRow {
  id: number;
  self_key: string;
  kind: string;
  content: string;
  importance: number;
  confidence: number;
  status: string;
  source: string;
  source_conversation_id: string | null;
  source_message_id: string | null;
  subject_key: string | null;
  occurred_at: string | null;
  recall_count: number;
  last_recalled_at: string | null;
  review_required: number;
  created_at: string;
  updated_at: string;
}

export function mapSelfMemory(row: SelfMemoryRow): SelfMemory {
  return {
    id: String(row.id),
    selfKey: row.self_key,
    kind: row.kind as SelfMemory['kind'],
    content: row.content,
    importance: row.importance,
    confidence: row.confidence,
    status: row.status as SelfMemory['status'],
    source: row.source as SelfMemory['source'],
    sourceConversationId: row.source_conversation_id,
    sourceMessageId: row.source_message_id,
    subjectKey: row.subject_key,
    occurredAt: row.occurred_at,
    recallCount: row.recall_count,
    lastRecalledAt: row.last_recalled_at,
    reviewRequired: row.review_required === 1,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface SelfDesireRow {
  id: number;
  self_key: string;
  kind: string;
  content: string;
  intensity: number;
  status: string;
  source: string;
  origin_memory_id: number | null;
  cooldown_until: string | null;
  expires_at: string | null;
  last_acted_at: string | null;
  act_count: number;
  created_at: string;
  updated_at: string;
}

export function mapSelfDesire(row: SelfDesireRow): SelfDesire {
  return {
    id: String(row.id),
    selfKey: row.self_key,
    kind: row.kind as SelfDesire['kind'],
    content: row.content,
    intensity: row.intensity,
    status: row.status as SelfDesire['status'],
    source: row.source as SelfDesire['source'],
    originMemoryId: row.origin_memory_id === null ? null : String(row.origin_memory_id),
    cooldownUntil: row.cooldown_until,
    expiresAt: row.expires_at,
    lastActedAt: row.last_acted_at,
    actCount: row.act_count,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface SelfReflectionRow {
  id: number;
  self_key: string;
  kind: string;
  summary: string;
  narrative_before: string | null;
  narrative_after: string;
  narrative_version: number;
  status: string;
  memory_count: number;
  watermark_memory_id: number | null;
  created_at: string;
}

export function mapSelfReflection(row: SelfReflectionRow): SelfReflection {
  return {
    id: String(row.id),
    selfKey: row.self_key,
    kind: row.kind as SelfReflection['kind'],
    summary: row.summary,
    narrativeBefore: row.narrative_before,
    narrativeAfter: row.narrative_after,
    narrativeVersion: row.narrative_version,
    status: row.status as SelfReflection['status'],
    memoryCount: row.memory_count,
    watermarkMemoryId:
      row.watermark_memory_id === null ? null : String(row.watermark_memory_id),
    createdAt: row.created_at,
  };
}

export interface SelfStrategyRow {
  id: number;
  self_key: string;
  domain: string;
  key: string;
  statement: string;
  confidence: number;
  trials: number;
  successes: number;
  status: string;
  last_used_at: string | null;
  last_outcome_at: string | null;
  locked?: number | null;
  edited_at?: string | null;
  created_at: string;
  updated_at: string;
}

export function mapSelfStrategy(row: SelfStrategyRow): SelfStrategy {
  return {
    id: String(row.id),
    selfKey: row.self_key,
    domain: row.domain as SelfStrategy['domain'],
    key: row.key,
    statement: row.statement,
    confidence: row.confidence,
    trials: row.trials,
    successes: row.successes,
    status: row.status as SelfStrategy['status'],
    lastUsedAt: row.last_used_at,
    lastOutcomeAt: row.last_outcome_at,
    locked: row.locked === 1,
    editedAt: row.edited_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export interface SelfEventRow {
  id: number;
  self_key: string;
  actor: string;
  action: string;
  target_kind: string | null;
  target_id: string | null;
  summary: string | null;
  created_at: string;
}

export function mapSelfEvent(row: SelfEventRow): SelfEvent {
  return {
    id: String(row.id),
    selfKey: row.self_key,
    actor: row.actor as SelfEvent['actor'],
    action: row.action as SelfEvent['action'],
    targetKind: row.target_kind,
    targetId: row.target_id,
    summary: row.summary,
    createdAt: row.created_at,
  };
}

export interface SelfDateRow {
  id: number;
  self_key: string;
  kind: string;
  title: string;
  month: number;
  day: number;
  year: number | null;
  lead_days: number;
  enabled: number;
  last_announced_on: string | null;
  created_at: string;
  updated_at: string;
}

export function mapSelfDate(row: SelfDateRow): SelfDate {
  return {
    id: String(row.id),
    selfKey: row.self_key,
    kind: row.kind as SelfDate['kind'],
    title: row.title,
    month: row.month,
    day: row.day,
    year: row.year,
    leadDays: row.lead_days,
    enabled: row.enabled === 1,
    lastAnnouncedOn: row.last_announced_on,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}
