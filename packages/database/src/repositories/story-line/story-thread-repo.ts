import type { DatabaseInstance } from '../../client';
import { mapStoryThread, type StoryThreadRow } from './story-line-types';

export interface StoryThreadInsert {
  id: string;
  title: string;
  theme?: string;
  tags?: string[];
  status?: 'open' | 'closed';
  cliffhanger?: string | null;
  lastEventAt?: string | null;
  sourceSceneIds?: string[];
  legacyLastAt?: number | null;
  migratedFrom?: string | null;
  createdAt: string;
  updatedAt: string;
}

export function createStoryThreadRepo(db: DatabaseInstance) {
  const getStmt = db.prepare(`SELECT * FROM story_threads WHERE id = ?`);

  function get(id: string) {
    const row = getStmt.get(id) as StoryThreadRow | undefined;
    return row ? mapStoryThread(row) : null;
  }

  function insert(input: StoryThreadInsert): { thread: ReturnType<typeof mapStoryThread>; inserted: boolean } {
    const result = db.prepare(
      `INSERT OR IGNORE INTO story_threads(
         id,title,theme,tags_json,status,cliffhanger,last_event_at,
         source_scene_ids_json,legacy_last_at,migrated_from,created_at,updated_at)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?)`,
    ).run(
      input.id, input.title, input.theme ?? '', JSON.stringify(input.tags ?? []),
      input.status ?? 'open', input.cliffhanger ?? null, input.lastEventAt ?? null,
      JSON.stringify(input.sourceSceneIds ?? []), input.legacyLastAt ?? null,
      input.migratedFrom ?? null, input.createdAt, input.updatedAt,
    );
    return { thread: get(input.id)!, inserted: result.changes > 0 };
  }

  function list(status?: 'open' | 'closed') {
    const rows = (status
      ? db.prepare(`SELECT * FROM story_threads WHERE status=? ORDER BY last_event_at DESC, updated_at DESC`).all(status)
      : db.prepare(`SELECT * FROM story_threads ORDER BY last_event_at DESC, updated_at DESC`).all()
    ) as StoryThreadRow[];
    return rows.map(mapStoryThread);
  }

  function update(id: string, patch: {
    title?: string; theme?: string; tags?: string[]; status?: 'open' | 'closed';
    cliffhanger?: string | null; lastEventAt?: string | null; updatedAt: string;
    expectedVersion?: number;
  }) {
    const current = get(id);
    if (!current) return null;
    if (patch.expectedVersion !== undefined && patch.expectedVersion !== current.version) return false;
    const next = {
      title: patch.title ?? current.title,
      theme: patch.theme ?? current.theme,
      tags: patch.tags ?? current.tags,
      status: patch.status ?? current.status,
      cliffhanger: patch.cliffhanger === undefined ? current.cliffhanger : patch.cliffhanger,
      lastEventAt: patch.lastEventAt === undefined ? current.lastEventAt : patch.lastEventAt,
    };
    const unchanged = next.title === current.title && next.theme === current.theme
      && JSON.stringify(next.tags) === JSON.stringify(current.tags)
      && next.status === current.status && next.cliffhanger === current.cliffhanger
      && next.lastEventAt === current.lastEventAt;
    if (unchanged) return current;
    const result = db.prepare(
      `UPDATE story_threads SET title=?,theme=?,tags_json=?,status=?,cliffhanger=?,
         last_event_at=?,updated_at=?,version=version+1
       WHERE id=? AND version=?`,
    ).run(
      next.title, next.theme, JSON.stringify(next.tags), next.status,
      next.cliffhanger, next.lastEventAt,
      patch.updatedAt, id, current.version,
    );
    return result.changes > 0 ? get(id) : false;
  }

  function touchFromEvent(threadId: string, occurredAt: string, updatedAt: string): void {
    db.prepare(
      `UPDATE story_threads SET last_event_at=?, updated_at=?, version=version+1
       WHERE id=? AND (last_event_at IS NULL OR last_event_at < ?)`,
    ).run(occurredAt, updatedAt, threadId, occurredAt);
  }

  /** 移出、换绑或遗忘后，以仍 active 的事件重算；最大时间未变时不额外增加版本。 */
  function recalculateLastEventAt(threadId: string, updatedAt: string): void {
    db.prepare(
      `UPDATE story_threads SET
         last_event_at=(SELECT MAX(e.occurred_at) FROM story_events e
           WHERE e.thread_id=story_threads.id AND e.status='active'),
         updated_at=?, version=version+1
       WHERE id=? AND last_event_at IS NOT (
         SELECT MAX(e.occurred_at) FROM story_events e
           WHERE e.thread_id=story_threads.id AND e.status='active'
       )`,
    ).run(updatedAt, threadId);
  }

  function markMigrated(id: string, appliedAt: string, summary: unknown): void {
    db.prepare(
      `INSERT OR REPLACE INTO story_migrations(id,applied_at,summary_json) VALUES (?,?,?)`,
    ).run(id, appliedAt, JSON.stringify(summary));
  }

  function migration(id: string): { appliedAt: string; summary: unknown } | null {
    const row = db.prepare(`SELECT applied_at,summary_json FROM story_migrations WHERE id=?`)
      .get(id) as { applied_at: string; summary_json: string } | undefined;
    if (!row) return null;
    try { return { appliedAt: row.applied_at, summary: JSON.parse(row.summary_json) }; }
    catch { return { appliedAt: row.applied_at, summary: null }; }
  }

  return { get, insert, list, update, touchFromEvent, recalculateLastEventAt, markMigrated, migration };
}

export type StoryThreadRepo = ReturnType<typeof createStoryThreadRepo>;
