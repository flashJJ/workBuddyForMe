import { z } from 'zod';
import {
  STORY_EVENT_SOURCES,
  STORY_EVENT_STATUSES,
  STORY_THREAD_STATUSES,
} from '@wbfm/shared/types';
import type { DatabaseInstance } from '@wbfm/database';
import { restoreStoryReviews, type StoryReviewRestoreCounts } from './story-line/review';

const id = z.string().min(1).max(160);
const timestamp = z.string().min(1);
const eventSchema = z.object({
  id, sourceType: z.enum(STORY_EVENT_SOURCES), sourceKey: id, sourceEventId: id,
  meetingId: id.nullable().optional(), sceneId: id.nullable().optional(),
  memoryId: id.nullable().optional(), threadId: id.nullable().optional(),
  eventType: z.string().min(1).max(60), title: z.string().max(300),
  theme: z.string().nullable().optional(), tags: z.array(z.string().max(80)).max(30).optional(),
  cliffhanger: z.string().nullable().optional(), resolves: z.string().nullable().optional(),
  evidence: z.array(z.unknown()).max(30).optional(), occurredAt: timestamp,
  createdAt: timestamp, updatedAt: timestamp, status: z.enum(STORY_EVENT_STATUSES),
  version: z.number().int().min(1).optional(),
});
const threadSchema = z.object({
  id, title: z.string().max(160), theme: z.string().max(160).default(''),
  tags: z.array(z.string().max(80)).max(30).optional(), status: z.enum(STORY_THREAD_STATUSES),
  cliffhanger: z.string().nullable().optional(), lastEventAt: timestamp.nullable().optional(),
  sourceSceneIds: z.array(id).max(30).optional(), legacyLastAt: z.number().nullable().optional(),
  migratedFrom: z.string().nullable().optional(), version: z.number().int().min(1).optional(),
  createdAt: timestamp, updatedAt: timestamp,
});

export interface StoryLineRestoreCounts extends StoryReviewRestoreCounts {
  events: { imported: number; skipped: number };
  threads: { imported: number; skipped: number };
  migrations: { imported: number; skipped: number };
}

export interface StoryLineRestorePayload {
  events: unknown[];
  threads: unknown[];
  migrations: unknown[];
  reviews?: unknown[];
  reviewSources?: unknown[];
}

export function emptyStoryLineCounts(): StoryLineRestoreCounts {
  return { events: { imported: 0, skipped: 0 }, threads: { imported: 0, skipped: 0 },
    migrations: { imported: 0, skipped: 0 },
    reviews: { imported: 0, skipped: 0 }, sources: { imported: 0, skipped: 0 } };
}

/** 全量/增量均只插入缺失 ID/自然键，不用旧快照覆盖本地后续修改或删除。 */
export function restoreStoryLine(
  db: DatabaseInstance,
  payload: StoryLineRestorePayload,
): StoryLineRestoreCounts {
  const counts = emptyStoryLineCounts();
  const insertThread = db.prepare(`INSERT OR IGNORE INTO story_threads(
    id,title,theme,tags_json,status,cliffhanger,last_event_at,source_scene_ids_json,
    legacy_last_at,migrated_from,version,created_at,updated_at)
    VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  const threadExists = db.prepare(`SELECT 1 FROM story_threads WHERE id=?`);
  for (const raw of payload.threads) {
    const parsed = threadSchema.safeParse(raw);
    if (!parsed.success) { counts.threads.skipped++; continue; }
    const d = parsed.data;
    try {
      const changed = insertThread.run(d.id, d.title, d.theme, JSON.stringify(d.tags ?? []),
        d.status, d.cliffhanger ?? null, d.lastEventAt ?? null,
        JSON.stringify(d.sourceSceneIds ?? []), d.legacyLastAt ?? null,
        d.migratedFrom ?? null, d.version ?? 1, d.createdAt, d.updatedAt).changes > 0;
      counts.threads[changed ? 'imported' : 'skipped']++;
    } catch { counts.threads.skipped++; }
  }

  const memoryExists = db.prepare(`SELECT 1 FROM memories
    WHERE id=? AND status='active' AND scope <> 'global'
      AND (ttl_at IS NULL OR ttl_at > ?)`);
  const sourceExists = db.prepare(`SELECT 1 FROM meeting_memory_sources
    WHERE memory_id=? AND meeting_id=? AND source_event_id=?`);
  const insertEvent = db.prepare(`INSERT OR IGNORE INTO story_events(
    id,source_type,source_key,source_event_id,meeting_id,scene_id,memory_id,thread_id,
    event_type,title,theme,tags_json,cliffhanger,resolves,evidence_json,occurred_at,
    created_at,updated_at,status,version) VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`);
  for (const raw of payload.events) {
    const parsed = eventSchema.safeParse(raw);
    if (!parsed.success) { counts.events.skipped++; continue; }
    const d = parsed.data;
    const now = new Date().toISOString();
    const invalidPerformanceMemory = d.sourceType === 'performance' && Boolean(d.memoryId);
    const missingMeetingMemory = d.sourceType === 'meeting' && d.status === 'active' && !d.memoryId;
    const invalidMeetingMemory = d.sourceType === 'meeting' && d.status === 'active' && Boolean(d.memoryId)
      && (!memoryExists.get(d.memoryId, now)
        || !sourceExists.get(d.memoryId, d.meetingId, d.sourceEventId));
    if (invalidPerformanceMemory || missingMeetingMemory || invalidMeetingMemory) {
      counts.events.skipped++;
      continue;
    }
    const threadId = d.threadId && threadExists.get(d.threadId) ? d.threadId : null;
    try {
      const changed = insertEvent.run(d.id, d.sourceType, d.sourceKey, d.sourceEventId,
        d.meetingId ?? null, d.sceneId ?? null, d.memoryId ?? null, threadId,
        d.eventType, d.title, d.theme ?? null, JSON.stringify(d.tags ?? []),
        d.cliffhanger ?? null, d.resolves ?? null, JSON.stringify(d.evidence ?? []),
        d.occurredAt, d.createdAt, d.updatedAt, d.status, d.version ?? 1).changes > 0;
      counts.events[changed ? 'imported' : 'skipped']++;
    } catch { counts.events.skipped++; }
  }

  for (const raw of payload.migrations) {
    const row = raw as { id?: unknown; appliedAt?: unknown; summary?: unknown };
    if (typeof row?.id !== 'string' || typeof row.appliedAt !== 'string') {
      counts.migrations.skipped++; continue;
    }
    const changed = db.prepare(`INSERT OR IGNORE INTO story_migrations(id,applied_at,summary_json)
      VALUES(?,?,?)`).run(row.id, row.appliedAt, JSON.stringify(row.summary ?? null)).changes > 0;
    counts.migrations[changed ? 'imported' : 'skipped']++;
  }

  // v13：最后恢复回顾；其来源校验依赖本函数已写入的事件及前序记忆/授权。
  const reviews = restoreStoryReviews(
    db, payload.reviews ?? [], payload.reviewSources ?? [],
  );
  counts.reviews = reviews.reviews;
  counts.sources = reviews.sources;
  return counts;
}
