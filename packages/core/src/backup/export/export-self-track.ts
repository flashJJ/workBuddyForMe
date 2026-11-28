import type { DatabaseInstance } from '@wbfm/database';

/**
 * v5.11 自我轨序列化（events 轨可选负载 self.json）。
 *
 * 只带可恢复的用户资产：档案、记忆、心愿、反思、策略、纪念日。
 * 审计（avatar_self_events）是诊断流水，不入档；时间线由档案/里程碑/日期/记忆聚合，
 * 不依赖审计。向量类数据不存在，无需重新嵌入。
 */

interface RawRow {
  [key: string]: unknown;
}

export interface SelfTrackCounts {
  profiles: number;
  memories: number;
  desires: number;
  reflections: number;
  strategies: number;
  dates: number;
}

export interface SelfTrackPayload {
  json: string;
  counts: SelfTrackCounts;
}

function parseList(value: unknown): string[] {
  if (typeof value !== 'string' || !value) return [];
  try {
    const parsed = JSON.parse(value) as unknown;
    return Array.isArray(parsed)
      ? parsed.filter((item): item is string => typeof item === 'string')
      : [];
  } catch {
    return [];
  }
}

function str(value: unknown): string | null {
  return typeof value === 'string' ? value : null;
}

function num(value: unknown, fallback = 0): number {
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

/** 档案；id 不随档（self_key 是自然键，恢复端按 key 幂等） */
function serializeProfile(row: RawRow) {
  return {
    selfKey: String(row.self_key),
    displayName: String(row.display_name),
    selfReference: str(row.self_reference),
    origin: str(row.origin),
    narrative: typeof row.narrative === 'string' ? row.narrative : '',
    narrativeVersion: num(row.narrative_version, 1),
    traits: parseList(row.traits_json),
    likes: parseList(row.likes_json),
    dislikes: parseList(row.dislikes_json),
    boundaries: parseList(row.boundaries_json),
    status: typeof row.status === 'string' ? row.status : 'active',
    originStoryAt: str(row.origin_story_at),
    lastReflectedAt: str(row.last_reflected_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function serializeMemory(row: RawRow) {
  return {
    id: String(row.id),
    selfKey: String(row.self_key),
    kind: String(row.kind),
    content: String(row.content),
    importance: num(row.importance, 0.5),
    confidence: num(row.confidence, 0.6),
    status: typeof row.status === 'string' ? row.status : 'active',
    source: String(row.source),
    sourceConversationId: str(row.source_conversation_id),
    sourceMessageId: str(row.source_message_id),
    subjectKey: str(row.subject_key),
    occurredAt: str(row.occurred_at),
    recallCount: num(row.recall_count),
    lastRecalledAt: str(row.last_recalled_at),
    reviewRequired: row.review_required === 1,
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function serializeDesire(row: RawRow) {
  return {
    id: String(row.id),
    selfKey: String(row.self_key),
    kind: String(row.kind),
    content: String(row.content),
    intensity: num(row.intensity, 0.5),
    status: typeof row.status === 'string' ? row.status : 'open',
    source: String(row.source),
    originMemoryId: row.origin_memory_id === null ? null : String(row.origin_memory_id),
    cooldownUntil: str(row.cooldown_until),
    expiresAt: str(row.expires_at),
    lastActedAt: str(row.last_acted_at),
    actCount: num(row.act_count),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function serializeReflection(row: RawRow) {
  return {
    id: String(row.id),
    selfKey: String(row.self_key),
    kind: String(row.kind),
    summary: String(row.summary),
    narrativeBefore: str(row.narrative_before),
    narrativeAfter: String(row.narrative_after),
    narrativeVersion: num(row.narrative_version, 1),
    status: typeof row.status === 'string' ? row.status : 'applied',
    memoryCount: num(row.memory_count),
    watermarkMemoryId:
      row.watermark_memory_id === null ? null : String(row.watermark_memory_id),
    createdAt: String(row.created_at),
  };
}

function serializeStrategy(row: RawRow) {
  return {
    id: String(row.id),
    selfKey: String(row.self_key),
    domain: String(row.domain),
    key: String(row.key),
    statement: String(row.statement),
    confidence: num(row.confidence, 0.5),
    trials: num(row.trials),
    successes: num(row.successes),
    status: typeof row.status === 'string' ? row.status : 'active',
    lastUsedAt: str(row.last_used_at),
    lastOutcomeAt: str(row.last_outcome_at),
    locked: row.locked === 1,
    editedAt: str(row.edited_at),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

function serializeDate(row: RawRow) {
  return {
    id: String(row.id),
    selfKey: String(row.self_key),
    kind: typeof row.kind === 'string' ? row.kind : 'custom',
    title: String(row.title),
    month: num(row.month, 1),
    day: num(row.day, 1),
    year: row.year === null ? null : num(row.year),
    leadDays: num(row.lead_days, 1),
    enabled: row.enabled === 1,
    lastAnnouncedOn: str(row.last_announced_on),
    createdAt: String(row.created_at),
    updatedAt: String(row.updated_at),
  };
}

export function serializeSelfTrack(db: DatabaseInstance): SelfTrackPayload {
  const select = (sql: string) => db.prepare(sql).all() as RawRow[];
  const selves = select(`SELECT * FROM avatar_selves ORDER BY id ASC`).map(serializeProfile);
  const memories = select(`SELECT * FROM avatar_self_memories ORDER BY id ASC`).map(
    serializeMemory,
  );
  const desires = select(`SELECT * FROM avatar_self_desires ORDER BY id ASC`).map(serializeDesire);
  const reflections = select(`SELECT * FROM avatar_self_reflections ORDER BY id ASC`).map(
    serializeReflection,
  );
  const strategies = select(`SELECT * FROM avatar_self_strategies ORDER BY id ASC`).map(
    serializeStrategy,
  );
  const dates = select(`SELECT * FROM avatar_self_dates ORDER BY id ASC`).map(serializeDate);
  const counts: SelfTrackCounts = {
    profiles: selves.length,
    memories: memories.length,
    desires: desires.length,
    reflections: reflections.length,
    strategies: strategies.length,
    dates: dates.length,
  };
  return {
    json: JSON.stringify(
      { selves, memories, desires, reflections, strategies, dates },
      null,
      2,
    ),
    counts,
  };
}
