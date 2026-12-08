import type { DatabaseInstance } from '../../client';
import {
  mapStoryEvent,
  type StoryEventInsert,
  type StoryEventListFilter,
  type StoryEventRow,
} from './story-line-types';

const MAX_LIMIT = 50;

export function createStoryEventRepo(db: DatabaseInstance) {
  function insert(input: StoryEventInsert): { event: ReturnType<typeof mapStoryEvent>; inserted: boolean } {
    const result = db.prepare(
      `INSERT OR IGNORE INTO story_events(
         id,source_type,source_key,source_event_id,meeting_id,scene_id,memory_id,thread_id,
         event_type,title,theme,tags_json,cliffhanger,resolves,evidence_json,
         occurred_at,created_at,updated_at,status)
       VALUES (?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,'active')`,
    ).run(
      input.id, input.sourceType, input.sourceKey, input.sourceEventId,
      input.meetingId ?? null, input.sceneId ?? null, input.memoryId ?? null,
      input.threadId ?? null, input.eventType, input.title, input.theme ?? null,
      JSON.stringify(input.tags ?? []), input.cliffhanger ?? null, input.resolves ?? null,
      JSON.stringify(input.evidence ?? []), input.occurredAt, input.createdAt, input.updatedAt,
    );
    return {
      event: getBySourceKey(input.sourceType, input.sourceKey)!,
      inserted: result.changes > 0,
    };
  }

  function getById(id: string) {
    const row = db.prepare(`SELECT * FROM story_events WHERE id = ?`).get(id) as StoryEventRow | undefined;
    return row ? mapStoryEvent(row) : null;
  }

  function getBySourceKey(sourceType: string, sourceKey: string) {
    const row = db.prepare(`SELECT * FROM story_events WHERE source_type=? AND source_key=?`)
      .get(sourceType, sourceKey) as StoryEventRow | undefined;
    return row ? mapStoryEvent(row) : null;
  }

  function list(filter: StoryEventListFilter = {}) {
    const clauses = ['1=1'];
    const params: unknown[] = [];
    for (const [column, value] of [
      ['source_type', filter.sourceType], ['meeting_id', filter.meetingId],
      ['scene_id', filter.sceneId], ['memory_id', filter.memoryId],
      ['thread_id', filter.threadId], ['status', filter.status ?? 'active'],
    ] as const) {
      if (value) clauses.push(`${column} = ?`), params.push(value);
    }
    if (filter.keyword?.trim()) {
      clauses.push(`(title LIKE ? OR theme LIKE ? OR tags_json LIKE ?)`);
      const keyword = `%${filter.keyword.trim()}%`;
      params.push(keyword, keyword, keyword);
    }
    if (filter.beforeOccurredAt && filter.beforeId) {
      clauses.push(`(occurred_at < ? OR (occurred_at = ? AND id < ?))`);
      params.push(filter.beforeOccurredAt, filter.beforeOccurredAt, filter.beforeId);
    }
    const limit = Math.min(MAX_LIMIT, Math.max(1, filter.limit ?? 30));
    const rows = db.prepare(
      `SELECT * FROM story_events WHERE ${clauses.join(' AND ')}
       ORDER BY occurred_at DESC, id DESC LIMIT ${limit + 1}`,
    ).all(...params) as StoryEventRow[];
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map(mapStoryEvent);
    const last = items.at(-1);
    return {
      items,
      nextCursor: hasMore && last ? `${last.occurredAt}|${last.id}` : null,
    };
  }

  function setThread(eventId: string, threadId: string | null, updatedAt: string): boolean {
    return db.prepare(`UPDATE story_events SET thread_id=?, updated_at=? WHERE id=?`)
      .run(threadId, updatedAt, eventId).changes > 0;
  }

  function forget(eventId: string, updatedAt: string): boolean {
    return db.prepare(
      `UPDATE story_events SET status='forgotten', thread_id=NULL, updated_at=? WHERE id=? AND status='active'`,
    ).run(updatedAt, eventId).changes > 0;
  }

  function forgetForMemory(memoryId: string, updatedAt: string): number {
    return db.prepare(
      `UPDATE story_events SET status='forgotten', thread_id=NULL, updated_at=?
       WHERE memory_id=? AND status='active'`,
    ).run(updatedAt, memoryId).changes;
  }

  return { insert, getById, getBySourceKey, list, setThread, forget, forgetForMemory };
}

export type StoryEventRepo = ReturnType<typeof createStoryEventRepo>;
