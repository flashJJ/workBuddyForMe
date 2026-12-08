import type { Database } from 'better-sqlite3';

/**
 * v6.21：跨会议/演出的故事线事件与线索（纯加法）。
 * 会议事件不复制 memories.content；source_key 包含会议与来源事件，避免跨会议碰撞。
 * 不使用外键级联删除，防止记忆/场景治理误删审计线索。
 */
export function migrateV069(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS story_threads (
      id TEXT PRIMARY KEY,
      title TEXT NOT NULL,
      theme TEXT NOT NULL DEFAULT '',
      tags_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'open',
      cliffhanger TEXT,
      last_event_at TEXT,
      source_scene_ids_json TEXT NOT NULL DEFAULT '[]',
      legacy_last_at REAL,
      migrated_from TEXT,
      version INTEGER NOT NULL DEFAULT 1,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_story_threads_status
      ON story_threads(status, last_event_at DESC);

    CREATE TABLE IF NOT EXISTS story_events (
      id TEXT PRIMARY KEY,
      source_type TEXT NOT NULL,
      source_key TEXT NOT NULL,
      source_event_id TEXT NOT NULL,
      meeting_id TEXT,
      scene_id TEXT,
      memory_id TEXT,
      thread_id TEXT REFERENCES story_threads(id) ON DELETE SET NULL,
      event_type TEXT NOT NULL,
      title TEXT NOT NULL,
      theme TEXT,
      tags_json TEXT NOT NULL DEFAULT '[]',
      cliffhanger TEXT,
      resolves TEXT,
      evidence_json TEXT NOT NULL DEFAULT '[]',
      occurred_at TEXT NOT NULL,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'active',
      version INTEGER NOT NULL DEFAULT 1,
      UNIQUE(source_type, source_key)
    );
    CREATE INDEX IF NOT EXISTS idx_story_events_time
      ON story_events(occurred_at DESC, id DESC);
    CREATE INDEX IF NOT EXISTS idx_story_events_meeting
      ON story_events(meeting_id, occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_story_events_scene
      ON story_events(scene_id, occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_story_events_memory
      ON story_events(memory_id, occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_story_events_thread
      ON story_events(thread_id, occurred_at DESC);
    CREATE INDEX IF NOT EXISTS idx_story_events_status_time
      ON story_events(status, occurred_at DESC);

    CREATE TABLE IF NOT EXISTS story_migrations (
      id TEXT PRIMARY KEY,
      applied_at TEXT NOT NULL,
      summary_json TEXT NOT NULL
    );
  `);
}
