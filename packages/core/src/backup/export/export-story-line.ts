import type { DatabaseInstance, StoryEventRow, StoryThreadRow } from '@wbfm/database';
import type { StoryReviewStatus } from '@wbfm/shared/types';

interface ReviewRow {
  id: string; assistant_id: string; week_key: string; week_start: string; week_end: string;
  status: StoryReviewStatus; title: string; content: string; version: number;
  generation_json: string; invalid_reason: string | null;
  created_at: string; updated_at: string; confirmed_at: string | null; discarded_at: string | null;
}
interface ReviewSourceRow {
  review_id: string; event_id: string; memory_id: string | null; source_key: string;
  meeting_id: string | null; created_at: string;
}

/** v6.21：故事事件/线索/迁移标记；v7.0 增加回顾及来源。事件不含记忆正文。 */
export function serializeStoryLineTrack(db: DatabaseInstance): {
  files: Record<string, string>;
  counts: { events: number; threads: number; migrations: number; reviews: number; reviewSources: number };
} {
  const events = db.prepare(`SELECT * FROM story_events ORDER BY occurred_at,id`).all() as StoryEventRow[];
  const threads = db.prepare(`SELECT * FROM story_threads ORDER BY created_at,id`).all() as StoryThreadRow[];
  const migrations = db.prepare(`SELECT id,applied_at,summary_json FROM story_migrations ORDER BY id`)
    .all() as Array<{ id: string; applied_at: string; summary_json: string }>;
  const reviews = db.prepare(`SELECT * FROM story_reviews ORDER BY created_at,id`).all() as ReviewRow[];
  const reviewSources = db.prepare(`SELECT * FROM story_review_sources ORDER BY review_id,event_id`)
    .all() as ReviewSourceRow[];
  return {
    files: {
      'storyEvents.json': JSON.stringify(events.map((row) => ({
        id: row.id, sourceType: row.source_type, sourceKey: row.source_key,
        sourceEventId: row.source_event_id, meetingId: row.meeting_id, sceneId: row.scene_id,
        memoryId: row.memory_id, threadId: row.thread_id, eventType: row.event_type,
        title: row.title, theme: row.theme, tags: safeJson(row.tags_json, []),
        cliffhanger: row.cliffhanger, resolves: row.resolves,
        evidence: safeJson(row.evidence_json, []), occurredAt: row.occurred_at,
        createdAt: row.created_at, updatedAt: row.updated_at, status: row.status, version: row.version,
      })), null, 2),
      'storyThreads.json': JSON.stringify(threads.map((row) => ({
        id: row.id, title: row.title, theme: row.theme, tags: safeJson(row.tags_json, []),
        status: row.status, cliffhanger: row.cliffhanger, lastEventAt: row.last_event_at,
        sourceSceneIds: safeJson(row.source_scene_ids_json, []), legacyLastAt: row.legacy_last_at,
        migratedFrom: row.migrated_from, version: row.version,
        createdAt: row.created_at, updatedAt: row.updated_at,
      })), null, 2),
      'storyMigrations.json': JSON.stringify(migrations.map((row) => ({
        id: row.id, appliedAt: row.applied_at, summary: safeJson(row.summary_json, null),
      })), null, 2),
      'storyReviews.json': JSON.stringify(reviews.map((row) => ({
        id: row.id, assistantId: row.assistant_id, weekKey: row.week_key,
        weekStart: row.week_start, weekEnd: row.week_end, status: row.status,
        title: row.title, content: row.content, version: row.version,
        generation: safeJson(row.generation_json, {}), invalidReason: row.invalid_reason,
        createdAt: row.created_at, updatedAt: row.updated_at,
        confirmedAt: row.confirmed_at, discardedAt: row.discarded_at,
      })), null, 2),
      'storyReviewSources.json': JSON.stringify(reviewSources.map((row) => ({
        reviewId: row.review_id, eventId: row.event_id, memoryId: row.memory_id,
        sourceKey: row.source_key, meetingId: row.meeting_id, createdAt: row.created_at,
      })), null, 2),
    },
    counts: { events: events.length, threads: threads.length, migrations: migrations.length,
      reviews: reviews.length, reviewSources: reviewSources.length },
  };
}

function safeJson(raw: string, fallback: unknown): unknown {
  try { return JSON.parse(raw); } catch { return fallback; }
}
