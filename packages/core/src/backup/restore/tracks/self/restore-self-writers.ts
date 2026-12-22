/** 自我轨后四张表恢复写入（从 restore-self-tables.ts 外提，守 260 行预警） */
import type { DatabaseInstance } from '@wbfm/database';
import {
  selfDateSchema,
  selfDesireSchema,
  selfReflectionSchema,
  selfStrategySchema,
} from './restore-self-schemas';

type SelfTableCount = { imported: number; skipped: number };

export function restoreDesires(db: DatabaseInstance, rows: unknown[], count: SelfTableCount): void {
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

export function restoreReflections(db: DatabaseInstance, rows: unknown[], count: SelfTableCount): void {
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

export function restoreStrategies(db: DatabaseInstance, rows: unknown[], count: SelfTableCount): void {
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

export function restoreDates(db: DatabaseInstance, rows: unknown[], count: SelfTableCount): void {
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
