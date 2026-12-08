import type { StoryEvent } from '@wbfm/shared/types';
import type { DatabaseInstance } from '../../client';
import { createStoryThreadRepo } from './story-thread-repo';
import { createStoryReviewRepo } from './story-review-repo';
import { applyScope, type MemoryScopeFilter } from '../chat/memory/memory-repo-types';
import {
  mapStoryEvent,
  type StoryEventInsert,
  type StoryEventListFilter,
  type StoryEventRow,
} from './story-line-types';

const MAX_LIMIT = 50;

type MeetingSourceEvent = Pick<StoryEvent,
  'sourceType' | 'memoryId' | 'meetingId' | 'sourceEventId' | 'sourceKey'>;

/** 会议故事事件必须能回查到同一记忆、会议、来源事件与自然键。 */
export function hasMatchingMeetingSource(
  db: DatabaseInstance,
  event: MeetingSourceEvent,
): boolean {
  if (event.sourceType !== 'meeting' || !event.memoryId || !event.meetingId) return false;
  return Boolean(db.prepare(`SELECT 1 FROM meeting_memory_sources ms
    WHERE ms.memory_id=? AND ms.meeting_id=? AND ms.source_event_id=?
      AND ?=ms.memory_id || ':' || ms.meeting_id || ':' || ms.source_event_key
    LIMIT 1`).get(event.memoryId, event.meetingId, event.sourceEventId, event.sourceKey));
}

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
    if (filter.eventIds !== undefined) {
      if (filter.eventIds.length === 0) return { items: [], nextCursor: null };
      clauses.push(`se.id IN (${filter.eventIds.map((_, index) => `@eventId${index}`).join(',')})`);
      filter.eventIds.forEach((eventId, index) => { params[`eventId${index}`] = eventId; });
    }
    if (filter.keyword?.trim()) {
      clauses.push(`(se.title LIKE @keyword OR se.theme LIKE @keyword OR se.tags_json LIKE @keyword)`);
      params.keyword = `%${filter.keyword.trim()}%`;
    }
    if (filter.afterOccurredAt) {
      clauses.push(`se.occurred_at >= @afterOccurredAt`);
      params.afterOccurredAt = filter.afterOccurredAt;
    }
    if (filter.beforeOccurredAt && filter.beforeId) {
      clauses.push(`(se.occurred_at < @beforeOccurredAt
        OR (se.occurred_at = @beforeOccurredAt AND se.id < @beforeId))`);
      params.beforeOccurredAt = filter.beforeOccurredAt;
      params.beforeId = filter.beforeId;
    } else if (filter.beforeOccurredAt) {
      clauses.push(`se.occurred_at < @beforeOccurredAt`);
      params.beforeOccurredAt = filter.beforeOccurredAt;
    }
    if (assistantScope) {
      const scope: string[] = [];
      applyScope(assistantScope, scope, params, 'm');
      clauses.push(`se.status = 'active'`);
      clauses.push(`(
        (se.source_type='performance' AND se.memory_id IS NULL) OR (
          se.source_type='meeting' AND se.memory_id IS NOT NULL
          AND m.status='active' AND m.scope <> 'global'
          AND m.superseded_by IS NULL
          AND (m.ttl_at IS NULL OR m.ttl_at > @now)
          AND EXISTS (
            SELECT 1 FROM meeting_memory_sources ms
            WHERE ms.memory_id=se.memory_id AND ms.meeting_id=se.meeting_id
              AND ms.source_event_id=se.source_event_id
              AND se.source_key=ms.memory_id || ':' || ms.meeting_id || ':' || ms.source_event_key
          )
          AND ${scope.join(' AND ')}
        )
      )`);
      params.now = new Date().toISOString();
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
    const previous = getById(eventId);
    if (!previous || previous.status !== 'active' || previous.threadId === threadId) return false;
    return db.transaction(() => {
      const changed = db.prepare(
        `UPDATE story_events SET thread_id=?, updated_at=?, version=version+1
         WHERE id=? AND status='active' AND thread_id IS NOT ?`,
      ).run(threadId, updatedAt, eventId, threadId).changes > 0;
      if (!changed) return false;
      const threads = createStoryThreadRepo(db);
      if (previous.threadId) threads.recalculateLastEventAt(previous.threadId, updatedAt);
      if (threadId) threads.recalculateLastEventAt(threadId, updatedAt);
      return true;
    })();
  }

  function forgetEvents(where: { eventId?: string; memoryId?: string; meetingOnly?: boolean },
    updatedAt: string): number {
    const clauses = [`status='active'`];
    const params: Record<string, unknown> = { updatedAt };
    if (where.eventId) { clauses.push('id=@eventId'); params.eventId = where.eventId; }
    if (where.memoryId) { clauses.push('memory_id=@memoryId'); params.memoryId = where.memoryId; }
    if (where.meetingOnly) clauses.push(`source_type='meeting'`);
    const rows = db.prepare(`SELECT id,thread_id FROM story_events WHERE ${clauses.join(' AND ')}`)
      .all(params) as Array<{ id: string; thread_id: string | null }>;
    if (rows.length === 0) return 0;
    const update = db.prepare(
      `UPDATE story_events SET status='forgotten', thread_id=NULL, updated_at=@updatedAt,
         version=version+1 WHERE id=@id AND status='active'`,
    );
    const threads = createStoryThreadRepo(db);
    const affected = new Set(rows.map((row) => row.thread_id).filter(Boolean) as string[]);
    let changed = 0;
    for (const row of rows) changed += update.run({ id: row.id, updatedAt }).changes;
    createStoryReviewRepo(db).invalidateForEvents(
      rows.map((row) => row.id), 'source-forgotten', updatedAt,
    );
    for (const threadId of affected) threads.recalculateLastEventAt(threadId, updatedAt);
    return changed;
  }

  function forget(eventId: string, updatedAt: string): boolean {
    return db.transaction(() => forgetEvents({ eventId }, updatedAt) > 0)();
  }

  function forgetForMemory(memoryId: string, updatedAt: string): number {
    return db.transaction(() => forgetEvents({ memoryId }, updatedAt))();
  }

  function forgetAllMeetings(updatedAt: string): number {
    return db.transaction(() => forgetEvents({ meetingOnly: true }, updatedAt))();
  }

  return { insert, getById, getBySourceKey, list, setThread, forget, forgetForMemory, forgetAllMeetings };
}

export type StoryEventRepo = ReturnType<typeof createStoryEventRepo>;
