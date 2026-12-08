import type { DatabaseInstance } from '../../client';
import { applyScope, type MemoryScopeFilter } from '../chat/memory/memory-repo-types';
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

  function list(filter: StoryEventListFilter = {}, assistantScope?: MemoryScopeFilter) {
    const clauses = ['1=1'];
    const params: Record<string, unknown> = {};
    const column = {
      sourceType: 'se.source_type', meetingId: 'se.meeting_id', sceneId: 'se.scene_id',
      memoryId: 'se.memory_id', threadId: 'se.thread_id', status: 'se.status',
    } as const;
    for (const key of Object.keys(column) as Array<keyof typeof column>) {
      const value = filter[key];
      if (!value) continue;
      clauses.push(`${column[key]} = @${key}`);
      params[key] = value;
    }
    if (!filter.status) {
      clauses.push(`se.status = 'active'`);
    }
    if (filter.keyword?.trim()) {
      clauses.push(`(se.title LIKE @keyword OR se.theme LIKE @keyword OR se.tags_json LIKE @keyword)`);
      params.keyword = `%${filter.keyword.trim()}%`;
    }
    if (filter.beforeOccurredAt && filter.beforeId) {
      clauses.push(`(se.occurred_at < @beforeOccurredAt
        OR (se.occurred_at = @beforeOccurredAt AND se.id < @beforeId))`);
      params.beforeOccurredAt = filter.beforeOccurredAt;
      params.beforeId = filter.beforeId;
    }
    if (assistantScope) {
      const scope: string[] = [];
      applyScope(assistantScope, scope, params, 'm');
      clauses.push(`(
        se.source_type='performance' OR (
          se.source_type='meeting' AND m.status='active' AND ${scope.join(' AND ')}
        )
      )`);
    }
    const limit = Math.min(MAX_LIMIT, Math.max(1, filter.limit ?? 30));
    params.limit = limit + 1;
    const join = assistantScope
      ? `LEFT JOIN memories m ON m.id=CAST(se.memory_id AS INTEGER)`
      : '';
    const rows = db.prepare(
      `SELECT se.* FROM story_events se ${join} WHERE ${clauses.join(' AND ')}
       ORDER BY se.occurred_at DESC, se.id DESC LIMIT @limit`,
    ).all(params) as StoryEventRow[];
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map(mapStoryEvent);
    const last = items.at(-1);
    return {
      items,
      nextCursor: hasMore && last ? `${last.occurredAt}|${last.id}` : null,
    };
  }

  function setThread(eventId: string, threadId: string | null, updatedAt: string): boolean {
    return db.prepare(
      `UPDATE story_events SET thread_id=?, updated_at=?, version=version+1
       WHERE id=? AND status='active' AND thread_id IS NOT ?`,
    ).run(threadId, updatedAt, eventId, threadId).changes > 0;
  }

  function forget(eventId: string, updatedAt: string): boolean {
    return db.prepare(
      `UPDATE story_events SET status='forgotten', thread_id=NULL, updated_at=?, version=version+1
       WHERE id=? AND status='active'`,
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
