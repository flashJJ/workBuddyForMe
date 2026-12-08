import type { DatabaseInstance } from '../../client';
import type {
  StoryReview,
  StoryReviewPage,
  StoryReviewSource,
  StoryReviewStatus,
} from '@wbfm/shared/types';
import { reviewSourceIntegrity } from './review-source-integrity';

interface ReviewRow {
  id: string;
  assistant_id: string;
  week_key: string;
  week_start: string;
  week_end: string;
  status: StoryReviewStatus;
  title: string;
  content: string;
  version: number;
  generation_json: string;
  invalid_reason: string | null;
  created_at: string;
  updated_at: string;
  confirmed_at: string | null;
  discarded_at: string | null;
}

export interface StoryReviewInsert {
  id: string;
  assistantId: string;
  weekKey: string;
  weekStart: string;
  weekEnd: string;
  status: StoryReviewStatus;
  title?: string;
  content?: string;
  generation?: StoryReview['generation'];
  createdAt: string;
  updatedAt: string;
}

export interface StoryReviewPatch {
  status?: StoryReviewStatus;
  title?: string;
  content?: string;
  invalidReason?: string | null;
  generation?: StoryReview['generation'];
  confirmedAt?: string | null;
  discardedAt?: string | null;
  updatedAt: string;
  expectedVersion?: number;
}

function parseGeneration(raw: string): StoryReview['generation'] {
  try { return JSON.parse(raw) as StoryReview['generation']; } catch { return {}; }
}

export function createStoryReviewRepo(db: DatabaseInstance) {
  const getStmt = db.prepare(`SELECT * FROM story_reviews WHERE id=?`);
  const sourceStmt = db.prepare(
    `SELECT event_id,memory_id,source_key,meeting_id FROM story_review_sources WHERE review_id=? ORDER BY event_id`,
  );

  function sources(reviewId: string): StoryReviewSource[] {
    return (sourceStmt.all(reviewId) as Array<{
      event_id: string; memory_id: string | null; source_key: string; meeting_id: string | null;
    }>).map((row) => ({
      eventId: row.event_id, memoryId: row.memory_id,
      sourceKey: row.source_key, meetingId: row.meeting_id,
    }));
  }

  function map(row: ReviewRow): StoryReview {
    return {
      id: row.id, assistantId: row.assistant_id, weekKey: row.week_key,
      weekStart: row.week_start, weekEnd: row.week_end, status: row.status,
      title: row.title, content: row.content, version: row.version,
      generation: parseGeneration(row.generation_json), invalidReason: row.invalid_reason,
      sources: sources(row.id), createdAt: row.created_at, updatedAt: row.updated_at,
      confirmedAt: row.confirmed_at, discardedAt: row.discarded_at,
    };
  }

  function get(id: string): StoryReview | null {
    const row = getStmt.get(id) as ReviewRow | undefined;
    return row ? map(row) : null;
  }

  function insert(input: StoryReviewInsert, sourceRows: StoryReviewSource[] = []): StoryReview {
    const generation = { ...(input.generation ?? {}), ...reviewSourceIntegrity(sourceRows) };
    db.prepare(`INSERT INTO story_reviews(
      id,assistant_id,week_key,week_start,week_end,status,title,content,version,
      generation_json,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?,1,?,?,?)`).run(
      input.id, input.assistantId, input.weekKey, input.weekStart, input.weekEnd,
      input.status, input.title ?? '', input.content ?? '',
      JSON.stringify(generation), input.createdAt, input.updatedAt,
    );
    replaceSources(input.id, sourceRows, input.createdAt);
    return get(input.id)!;
  }

  function replaceSources(id: string, rows: StoryReviewSource[], createdAt: string): void {
    const replace = db.transaction(() => {
      db.prepare(`DELETE FROM story_review_sources WHERE review_id=?`).run(id);
      const insert = db.prepare(`INSERT OR IGNORE INTO story_review_sources(
        review_id,event_id,memory_id,source_key,meeting_id,created_at) VALUES(?,?,?,?,?,?)`);
      for (const source of rows) {
        insert.run(id, source.eventId, source.memoryId, source.sourceKey, source.meetingId, createdAt);
      }
      const current = get(id);
      if (current) {
        db.prepare(`UPDATE story_reviews SET generation_json=? WHERE id=?`).run(
          JSON.stringify({ ...current.generation, ...reviewSourceIntegrity(rows) }), id,
        );
      }
    });
    replace();
  }

  function patch(id: string, input: StoryReviewPatch): StoryReview | false | null {
    const current = get(id);
    if (!current) return null;
    if (input.expectedVersion !== undefined && input.expectedVersion !== current.version) return false;
    const next = {
      status: input.status ?? current.status,
      title: input.title ?? current.title,
      content: input.content ?? current.content,
      invalidReason: input.invalidReason === undefined ? current.invalidReason : input.invalidReason,
      generation: input.generation === undefined ? current.generation : {
        ...input.generation,
        ...(current.generation.sourceCount === undefined ? {} : {
          sourceCount: current.generation.sourceCount,
          sourceDigest: current.generation.sourceDigest,
          sourceDigestAlgorithm: current.generation.sourceDigestAlgorithm,
        }),
      },
      confirmedAt: input.confirmedAt === undefined ? current.confirmedAt : input.confirmedAt,
      discardedAt: input.discardedAt === undefined ? current.discardedAt : input.discardedAt,
    };
    const result = db.prepare(`UPDATE story_reviews SET status=?,title=?,content=?,
      invalid_reason=?,generation_json=?,confirmed_at=?,discarded_at=?,updated_at=?,version=version+1
      WHERE id=? AND version=?`).run(
      next.status, next.title, next.content, next.invalidReason, JSON.stringify(next.generation),
      next.confirmedAt, next.discardedAt, input.updatedAt, id, current.version,
    );
    return result.changes > 0 ? get(id) : false;
  }

  function list(input: { assistantId: string; weekKey?: string; status?: StoryReviewStatus;
    keyword?: string; eventIds?: string[]; limit?: number; beforeUpdatedAt?: string }): StoryReviewPage {
    const clauses = ['assistant_id=@assistantId'];
    const params: Record<string, unknown> = { assistantId: input.assistantId,
      limit: Math.min(50, Math.max(1, input.limit ?? 20)) };
    if (input.weekKey) { clauses.push('week_key=@weekKey'); params.weekKey = input.weekKey; }
    if (input.status) { clauses.push('status=@status'); params.status = input.status; }
    if (input.keyword?.trim()) {
      clauses.push(`(story_reviews.title LIKE @keyword OR story_reviews.content LIKE @keyword
        OR EXISTS (SELECT 1 FROM story_review_sources rs
          JOIN story_events se ON se.id=rs.event_id
          WHERE rs.review_id=story_reviews.id AND (
            se.title LIKE @keyword OR se.theme LIKE @keyword OR se.tags_json LIKE @keyword)))`);
      params.keyword = `%${input.keyword.trim()}%`;
    }
    if (input.eventIds !== undefined) {
      if (input.eventIds.length === 0) return { items: [], nextCursor: null };
      clauses.push(`EXISTS (SELECT 1 FROM story_review_sources rs
        WHERE rs.review_id=story_reviews.id AND rs.event_id IN (
          ${input.eventIds.map((_, index) => `@eventId${index}`).join(',')}))`);
      input.eventIds.forEach((eventId, index) => { params[`eventId${index}`] = eventId; });
    }
    if (input.beforeUpdatedAt) {
      const separator = input.beforeUpdatedAt.lastIndexOf('|');
      const beforeUpdatedAt = separator > 0
        ? input.beforeUpdatedAt.slice(0, separator) : input.beforeUpdatedAt;
      const beforeId = separator > 0 ? input.beforeUpdatedAt.slice(separator + 1) : null;
      if (beforeId) {
        clauses.push(`(updated_at < @beforeUpdatedAt
          OR (updated_at = @beforeUpdatedAt AND id < @beforeId))`);
        params.beforeId = beforeId;
      } else {
        clauses.push('updated_at < @beforeUpdatedAt');
      }
      params.beforeUpdatedAt = beforeUpdatedAt;
    }
    const limit = input.limit ?? 20;
    params.limit = limit + 1;
    const rows = db.prepare(`SELECT * FROM story_reviews WHERE ${clauses.join(' AND ')}
      ORDER BY updated_at DESC, id DESC LIMIT @limit`).all(params) as ReviewRow[];
    const hasMore = rows.length > limit;
    const items = rows.slice(0, limit).map(map);
    const last = items.at(-1);
    return { items, nextCursor: hasMore && last ? `${last.updatedAt}|${last.id}` : null };
  }

  function activeForWeek(assistantId: string, weekKey: string): StoryReview | null {
    const row = db.prepare(`SELECT * FROM story_reviews WHERE assistant_id=? AND week_key=?
      AND status IN ('generating','draft','confirmed')
      ORDER BY CASE status WHEN 'confirmed' THEN 0 ELSE 1 END, updated_at DESC LIMIT 1`)
      .get(assistantId, weekKey) as ReviewRow | undefined;
    return row ? map(row) : null;
  }

  function latestFailedForWeek(assistantId: string, weekKey: string): StoryReview | null {
    const row = db.prepare(`SELECT * FROM story_reviews WHERE assistant_id=? AND week_key=?
      AND status='failed' ORDER BY updated_at DESC LIMIT 1`)
      .get(assistantId, weekKey) as ReviewRow | undefined;
    return row ? map(row) : null;
  }

  /** 事件遗忘事务内批量失效；只处理仍可能含正文的状态。 */
  function invalidateForEvents(
    eventIds: string[], reason: string, updatedAt: string,
  ): Array<{ id: string; weekKey: string }> {
    const ids = [...new Set(eventIds)].filter(Boolean);
    if (ids.length === 0) return [];
    const placeholders = ids.map((_, index) => `@eventId${index}`).join(',');
    const params: Record<string, unknown> = { reason, updatedAt };
    ids.forEach((eventId, index) => { params[`eventId${index}`] = eventId; });
    const rows = db.prepare(`SELECT DISTINCT r.id,r.week_key FROM story_reviews r
      JOIN story_review_sources s ON s.review_id=r.id
      WHERE s.event_id IN (${placeholders})
      AND r.status IN ('draft','confirmed','generating')`).all(params) as Array<{
        id: string; week_key: string;
      }>;
    const update = db.prepare(`UPDATE story_reviews SET status='invalidated',title='',content='',
      invalid_reason=@reason,updated_at=@updatedAt,version=version+1
      WHERE id=@id AND status IN ('draft','confirmed','generating')`);
    const invalidate = db.transaction(() => {
      for (const row of rows) update.run({ reason, updatedAt, id: row.id });
    });
    invalidate();
    return rows.map((row) => ({ id: row.id, weekKey: row.week_key }));
  }

  /**
   * 来源已判定无效时的紧急清除：不比较易过期的 version，只限定仍可含正文的状态。
   * expectedDigest 防止把旧检查结论误用于已换成新来源集合的生成任务。
   */
  function invalidateActive(
    id: string,
    input: { reason: string; updatedAt: string; expectedDigest: string | null },
  ): StoryReview | false | null {
    const result = db.prepare(`UPDATE story_reviews SET status='invalidated',title='',content='',
      invalid_reason=@reason,updated_at=@updatedAt,version=version+1
      WHERE id=@id AND status IN ('draft','confirmed','generating')
        AND (CASE WHEN json_valid(generation_json)
          THEN json_extract(generation_json, '$.sourceDigest') ELSE NULL END) IS @expectedDigest`).run({
      id, reason: input.reason, updatedAt: input.updatedAt,
      expectedDigest: input.expectedDigest,
    });
    if (result.changes === 0) {
      const current = get(id);
      if (current && ['invalidated', 'discarded', 'failed'].includes(current.status)) return current;
      return current ? false : null;
    }
    return get(id);
  }

  function withSourceEvent(eventId: string): StoryReview[] {
    const rows = db.prepare(`SELECT r.* FROM story_reviews r
      JOIN story_review_sources s ON s.review_id=r.id
      WHERE s.event_id=? AND r.status IN ('draft','confirmed','generating')`).all(eventId) as ReviewRow[];
    return rows.map(map);
  }

  function withSourceMemory(memoryId: string): StoryReview[] {
    const rows = db.prepare(`SELECT r.* FROM story_reviews r
      JOIN story_review_sources s ON s.review_id=r.id
      WHERE s.memory_id=? AND r.status IN ('draft','confirmed','generating')`).all(memoryId) as ReviewRow[];
    return rows.map(map);
  }

  return { get, insert, patch, list, activeForWeek, latestFailedForWeek,
    replaceSources, invalidateForEvents, invalidateActive, withSourceEvent, withSourceMemory };
}

export type StoryReviewRepo = ReturnType<typeof createStoryReviewRepo>;
