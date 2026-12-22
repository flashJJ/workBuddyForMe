import type { DatabaseInstance } from '@wbfm/database';
import { selfMemorySchema, selfProfileSchema } from './restore-self-schemas';
import { restoreDates, restoreDesires, restoreReflections, restoreStrategies } from './restore-self-writers';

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
