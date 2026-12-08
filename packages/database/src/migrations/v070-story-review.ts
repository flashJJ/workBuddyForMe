import type { Database } from 'better-sqlite3';

/**
 * v7.0：周度故事回顾与来源依赖（纯加法）。
 * 正文只存在 reviews；source 行保存事件/记忆身份，用于重新授权与失效。
 * 不使用级联删除，避免原记忆/事件治理误删审计记录。
 */
export function migrateV070(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS story_reviews (
      id TEXT PRIMARY KEY,
      assistant_id TEXT NOT NULL,
      week_key TEXT NOT NULL,
      week_start TEXT NOT NULL,
      week_end TEXT NOT NULL,
      status TEXT NOT NULL,
      title TEXT NOT NULL DEFAULT '',
      content TEXT NOT NULL DEFAULT '',
      version INTEGER NOT NULL DEFAULT 1,
      generation_json TEXT NOT NULL DEFAULT '{}',
      invalid_reason TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      confirmed_at TEXT,
      discarded_at TEXT
    );
    CREATE INDEX IF NOT EXISTS idx_story_reviews_assistant_week
      ON story_reviews(assistant_id, week_key, updated_at DESC);
    CREATE INDEX IF NOT EXISTS idx_story_reviews_status_week
      ON story_reviews(assistant_id, status, week_key DESC);
    CREATE UNIQUE INDEX IF NOT EXISTS uq_story_reviews_active_draft
      ON story_reviews(assistant_id, week_key)
      WHERE status IN ('generating', 'draft');
    CREATE UNIQUE INDEX IF NOT EXISTS uq_story_reviews_confirmed
      ON story_reviews(assistant_id, week_key)
      WHERE status = 'confirmed';

    CREATE TABLE IF NOT EXISTS story_review_sources (
      review_id TEXT NOT NULL REFERENCES story_reviews(id) ON DELETE CASCADE,
      event_id TEXT NOT NULL,
      memory_id TEXT,
      source_key TEXT NOT NULL,
      meeting_id TEXT,
      created_at TEXT NOT NULL,
      PRIMARY KEY(review_id, event_id)
    );
    CREATE INDEX IF NOT EXISTS idx_story_review_sources_event
      ON story_review_sources(event_id, review_id);
    CREATE INDEX IF NOT EXISTS idx_story_review_sources_memory
      ON story_review_sources(memory_id, review_id);
  `);
}
