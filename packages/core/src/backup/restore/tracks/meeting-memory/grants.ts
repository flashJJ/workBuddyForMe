import type { DatabaseInstance } from '@wbfm/database';
import type { z } from 'zod';
import { meetingMemoryGrantSchema } from './schemas';
import type { ImportedGrantTracker } from './grant-state';

const EPOCH = '1970-01-01T00:00:00.000Z';
type GrantEntry = z.infer<typeof meetingMemoryGrantSchema>;

interface RestoreGrantsInput {
  db: DatabaseInstance;
  results: ParsedGrants['results'];
  restoredMemoryIds: ReadonlySet<string>;
  trackExisting: boolean;
  grantState: ImportedGrantTracker;
  isMeetingMember: (meetingId: string, assistantId: string) => boolean;
  counts: { imported: number; skipped: number };
}

export interface ParsedGrants {
  results: Array<{ raw: unknown; parsed: ReturnType<typeof meetingMemoryGrantSchema.safeParse> }>;
  complete: boolean;
  malformedMemoryIds: Set<string>;
}

export function parseGrants(rows: unknown[]): ParsedGrants {
  const results = rows.map((raw) => ({ raw, parsed: meetingMemoryGrantSchema.safeParse(raw) }));
  const malformedMemoryIds = new Set<string>();
  for (const { raw, parsed } of results) {
    if (parsed.success || !raw || typeof raw !== 'object' || !('memoryId' in raw)) continue;
    const memoryId = String((raw as { memoryId: unknown }).memoryId);
    if (/^\d+$/.test(memoryId)) malformedMemoryIds.add(memoryId);
  }
  return { results, complete: results.every(({ parsed }) => parsed.success), malformedMemoryIds };
}

/** 新恢复记忆写完整授权；既有记忆只读重建跟踪，任何情况下都不借恢复扩权。 */
export function restoreGrants(input: RestoreGrantsInput): {
  allowed: Map<string, Set<string>>; coveredMemoryIds: Set<string>;
} {
  const { db, restoredMemoryIds, grantState, counts } = input;
  const memoryScope = db.prepare(`SELECT scope FROM memories WHERE id = ?`);
  const sourceMeetings = db.prepare(`SELECT meeting_id FROM meeting_memory_sources WHERE memory_id = ?`);
  const assistantExists = db.prepare(`SELECT 1 FROM assistants WHERE id = ?`);
  const allowed = new Map<string, Set<string>>();
  const coveredMemoryIds = new Set<string>();
  const cleared = new Set<string>();
  for (const { parsed } of input.results) {
    const d = parsed.success ? parsed.data : null;
    const scope = d
      ? (memoryScope.get(d.memoryId) as { scope: string } | undefined)?.scope : undefined;
    const meetings = d
      ? sourceMeetings.all(d.memoryId) as Array<{ meeting_id: string }> : [];
    const valid = Boolean(d && scope === 'meeting' && assistantExists.get(d.assistantId)
      && meetings.some((row) => input.isMeetingMember(row.meeting_id, d!.assistantId)));
    if (d && valid) {
      coveredMemoryIds.add(d.memoryId);
      const ids = allowed.get(d.memoryId) ?? new Set<string>();
      ids.add(d.assistantId);
      allowed.set(d.memoryId, ids);
    }
    const isNew = Boolean(d && restoredMemoryIds.has(d.memoryId));
    if (!d || !valid) {
      counts.skipped++;
      continue;
    }
    restoreOne(db, d, {
      isNew, trackExisting: input.trackExisting, grantState, cleared, counts,
    });
  }
  return { allowed, coveredMemoryIds };
}

function restoreOne(
  db: DatabaseInstance,
  d: GrantEntry,
  state: {
    isNew: boolean; trackExisting: boolean; grantState: ImportedGrantTracker;
    cleared: Set<string>; counts: { imported: number; skipped: number };
  },
): void {
  const createdAt = d.createdAt ?? EPOCH;
  if (!state.isNew) {
    if (state.trackExisting) {
      const existing = db.prepare(
        `SELECT created_at FROM meeting_memory_grants WHERE memory_id=? AND assistant_id=?`,
      ).get(d.memoryId, d.assistantId) as { created_at: string } | undefined;
      if (existing?.created_at === createdAt) state.grantState.track(d.memoryId, d.assistantId, createdAt);
    }
    state.counts.skipped++;
    return;
  }
  try {
    if (!state.cleared.has(d.memoryId)) {
      db.prepare(`DELETE FROM meeting_memory_grants WHERE memory_id = ?`).run(d.memoryId);
      state.cleared.add(d.memoryId);
    }
    const changed = db.prepare(
      `INSERT OR IGNORE INTO meeting_memory_grants(memory_id,assistant_id,created_at) VALUES (?,?,?)`,
    ).run(d.memoryId, d.assistantId, createdAt).changes > 0;
    if (changed) state.grantState.track(d.memoryId, d.assistantId, createdAt);
    state.counts[changed ? 'imported' : 'skipped']++;
  } catch {
    state.counts.skipped++;
  }
}
