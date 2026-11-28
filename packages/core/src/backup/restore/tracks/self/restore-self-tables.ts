import type { DatabaseInstance } from '@wbfm/database';
import {
  selfDateSchema,
  selfDesireSchema,
  selfMemorySchema,
  selfProfileSchema,
  selfReflectionSchema,
  selfStrategySchema,
} from './restore-self-schemas';

/**
 * v5.11 自我轨逐表恢复（INSERT OR IGNORE，保留 id；档案按 self_key 幂等）。
 * 负载校验在 restore-self-schemas.ts，这里只负责落库与计数。
 */

export interface SelfTableCount {
  imported: number;
  skipped: number;
}

export interface SelfTableCounts {
  profiles: SelfTableCount;
  memories: SelfTableCount;
  desires: SelfTableCount;
  reflections: SelfTableCount;
  strategies: SelfTableCount;
  dates: SelfTableCount;
}

function emptyCounts(): SelfTableCounts {
  const count = (): SelfTableCount => ({ imported: 0, skipped: 0 });
  return {
    profiles: count(),
    memories: count(),
    desires: count(),
    reflections: count(),
    strategies: count(),
    dates: count(),
  };
}

/** 档案以 self_key 为自然键：已存在即跳过，不覆盖本机自我 */
function restoreProfiles(db: DatabaseInstance, rows: unknown[], count: SelfTableCount): void {
  const exists = db.prepare(`SELECT 1 FROM avatar_selves WHERE self_key = ?`);
  const insert = db.prepare(
    `INSERT INTO avatar_selves(
       self_key, display_name, self_reference, origin, narrative, narrative_version,
       traits_json, likes_json, dislikes_json, boundaries_json, status,
       origin_story_at, last_reflected_at, created_at, updated_at)
     VALUES (
       @selfKey, @displayName, @selfReference, @origin, @narrative, @narrativeVersion,
       @traits, @likes, @dislikes, @boundaries, @status,
       @originStoryAt, @lastReflectedAt, @createdAt, @updatedAt)`,
  );
  for (const raw of rows) {
    const parsed = selfProfileSchema.safeParse(raw);
    if (!parsed.success) {
      count.skipped++;
      continue;
    }
    const row = parsed.data;
    if (exists.get(row.selfKey)) {
      count.skipped++;
      continue;
    }
    try {
      insert.run({
        ...row,
        selfReference: row.selfReference ?? null,
        origin: row.origin ?? null,
        narrative: row.narrative ?? '',
        narrativeVersion: row.narrativeVersion ?? 1,
        traits: JSON.stringify(row.traits ?? []),
        likes: JSON.stringify(row.likes ?? []),
        dislikes: JSON.stringify(row.dislikes ?? []),
        boundaries: JSON.stringify(row.boundaries ?? []),
        status: row.status ?? 'active',
        originStoryAt: row.originStoryAt ?? null,
        lastReflectedAt: row.lastReflectedAt ?? null,
      });
      count.imported++;
    } catch {
      count.skipped++;
    }
  }
}

function restoreMemories(db: DatabaseInstance, rows: unknown[], count: SelfTableCount): void {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO avatar_self_memories(
       id, self_key, kind, content, importance, confidence, status, source,
       source_conversation_id, source_message_id, subject_key, occurred_at,
       recall_count, last_recalled_at, review_required, created_at, updated_at)
     VALUES (
       @id, @selfKey, @kind, @content, @importance, @confidence, @status, @source,
       @sourceConversationId, @sourceMessageId, @subjectKey, @occurredAt,
       @recallCount, @lastRecalledAt, @reviewRequired, @createdAt, @updatedAt)`,
  );
  for (const raw of rows) {
    const parsed = selfMemorySchema.safeParse(raw);
    if (!parsed.success) {
      count.skipped++;
      continue;
    }
    const row = parsed.data;
    try {
      const result = insert.run({
        ...row,
        id: Number(row.id),
        importance: row.importance ?? 0.5,
        confidence: row.confidence ?? 0.6,
        status: row.status ?? 'active',
        sourceConversationId: row.sourceConversationId ?? null,
        sourceMessageId: row.sourceMessageId ?? null,
        subjectKey: row.subjectKey ?? null,
        occurredAt: row.occurredAt ?? null,
        recallCount: row.recallCount ?? 0,
        lastRecalledAt: row.lastRecalledAt ?? null,
        reviewRequired: row.reviewRequired ? 1 : 0,
      });
      if (result.changes > 0) count.imported++;
      else count.skipped++;
    } catch {
      count.skipped++;
    }
  }
}

function restoreDesires(db: DatabaseInstance, rows: unknown[], count: SelfTableCount): void {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO avatar_self_desires(
       id, self_key, kind, content, intensity, status, source, origin_memory_id,
       cooldown_until, expires_at, last_acted_at, act_count, created_at, updated_at)
     VALUES (
       @id, @selfKey, @kind, @content, @intensity, @status, @source, @originMemoryId,
       @cooldownUntil, @expiresAt, @lastActedAt, @actCount, @createdAt, @updatedAt)`,
  );
  for (const raw of rows) {
    const parsed = selfDesireSchema.safeParse(raw);
    if (!parsed.success) {
      count.skipped++;
      continue;
    }
    const row = parsed.data;
    try {
      const result = insert.run({
        ...row,
        id: Number(row.id),
        intensity: row.intensity ?? 0.5,
        status: row.status ?? 'open',
        originMemoryId: row.originMemoryId ? Number(row.originMemoryId) : null,
        cooldownUntil: row.cooldownUntil ?? null,
        expiresAt: row.expiresAt ?? null,
        lastActedAt: row.lastActedAt ?? null,
        actCount: row.actCount ?? 0,
      });
      if (result.changes > 0) count.imported++;
      else count.skipped++;
    } catch {
      count.skipped++;
    }
  }
}

function restoreReflections(db: DatabaseInstance, rows: unknown[], count: SelfTableCount): void {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO avatar_self_reflections(
       id, self_key, kind, summary, narrative_before, narrative_after,
       narrative_version, status, memory_count, watermark_memory_id, created_at)
     VALUES (
       @id, @selfKey, @kind, @summary, @narrativeBefore, @narrativeAfter,
       @narrativeVersion, @status, @memoryCount, @watermarkMemoryId, @createdAt)`,
  );
  for (const raw of rows) {
    const parsed = selfReflectionSchema.safeParse(raw);
    if (!parsed.success) {
      count.skipped++;
      continue;
    }
    const row = parsed.data;
    try {
      const result = insert.run({
        ...row,
        id: Number(row.id),
        narrativeBefore: row.narrativeBefore ?? null,
        narrativeVersion: row.narrativeVersion ?? 1,
        status: row.status ?? 'applied',
        memoryCount: row.memoryCount ?? 0,
        watermarkMemoryId: row.watermarkMemoryId ? Number(row.watermarkMemoryId) : null,
      });
      if (result.changes > 0) count.imported++;
      else count.skipped++;
    } catch {
      count.skipped++;
    }
  }
}

function restoreStrategies(db: DatabaseInstance, rows: unknown[], count: SelfTableCount): void {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO avatar_self_strategies(
       id, self_key, domain, key, statement, confidence, trials, successes, status,
       last_used_at, last_outcome_at, locked, edited_at, created_at, updated_at)
     VALUES (
       @id, @selfKey, @domain, @key, @statement, @confidence, @trials, @successes, @status,
       @lastUsedAt, @lastOutcomeAt, @locked, @editedAt, @createdAt, @updatedAt)`,
  );
  for (const raw of rows) {
    const parsed = selfStrategySchema.safeParse(raw);
    if (!parsed.success) {
      count.skipped++;
      continue;
    }
    const row = parsed.data;
    try {
      const result = insert.run({
        ...row,
        id: Number(row.id),
        confidence: row.confidence ?? 0.5,
        trials: row.trials ?? 0,
        successes: row.successes ?? 0,
        status: row.status ?? 'active',
        lastUsedAt: row.lastUsedAt ?? null,
        lastOutcomeAt: row.lastOutcomeAt ?? null,
        locked: row.locked ? 1 : 0,
        editedAt: row.editedAt ?? null,
      });
      if (result.changes > 0) count.imported++;
      else count.skipped++;
    } catch {
      count.skipped++;
    }
  }
}

function restoreDates(db: DatabaseInstance, rows: unknown[], count: SelfTableCount): void {
  const insert = db.prepare(
    `INSERT OR IGNORE INTO avatar_self_dates(
       id, self_key, kind, title, month, day, year, lead_days, enabled,
       last_announced_on, created_at, updated_at)
     VALUES (
       @id, @selfKey, @kind, @title, @month, @day, @year, @leadDays, @enabled,
       @lastAnnouncedOn, @createdAt, @updatedAt)`,
  );
  for (const raw of rows) {
    const parsed = selfDateSchema.safeParse(raw);
    if (!parsed.success) {
      count.skipped++;
      continue;
    }
    const row = parsed.data;
    try {
      const result = insert.run({
        ...row,
        id: Number(row.id),
        kind: row.kind ?? 'custom',
        year: row.year ?? null,
        leadDays: row.leadDays ?? 1,
        enabled: row.enabled === false ? 0 : 1,
        lastAnnouncedOn: row.lastAnnouncedOn ?? null,
      });
      if (result.changes > 0) count.imported++;
      else count.skipped++;
    } catch {
      count.skipped++;
    }
  }
}

export interface SelfTrackPayloadRows {
  selves: unknown[];
  memories: unknown[];
  desires: unknown[];
  reflections: unknown[];
  strategies: unknown[];
  dates: unknown[];
}

export function restoreSelfTables(
  db: DatabaseInstance,
  payload: SelfTrackPayloadRows,
): SelfTableCounts {
  const counts = emptyCounts();
  restoreProfiles(db, payload.selves, counts.profiles);
  restoreMemories(db, payload.memories, counts.memories);
  restoreDesires(db, payload.desires, counts.desires);
  restoreReflections(db, payload.reflections, counts.reflections);
  restoreStrategies(db, payload.strategies, counts.strategies);
  restoreDates(db, payload.dates, counts.dates);
  return counts;
}
