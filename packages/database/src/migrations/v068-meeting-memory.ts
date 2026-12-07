import type { Database } from 'better-sqlite3';

/**
 * v6.20：会议记忆设置、候选、来源与成员授权（纯加法）。
 * 历史会议显式回填两个开关为 0；新会议由仓储创建时写 1。
 * 不使用外键级联：删除会议/消息不应自动扩散删除或公开正式记忆。
 */
export function migrateV068(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meeting_memory_settings (
      meeting_id TEXT PRIMARY KEY,
      read_enabled INTEGER NOT NULL DEFAULT 0,
      capture_enabled INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );

    INSERT OR IGNORE INTO meeting_memory_settings(meeting_id, read_enabled, capture_enabled, updated_at)
      SELECT id, 0, 0, COALESCE(finished_at, created_at) FROM meetings;

    CREATE TABLE IF NOT EXISTS meeting_memory_batches (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      status TEXT NOT NULL,
      trigger_kind TEXT NOT NULL,
      result_version INTEGER NOT NULL DEFAULT 1,
      source_fingerprint TEXT NOT NULL,
      error TEXT,
      created_at TEXT NOT NULL,
      completed_at TEXT,
      UNIQUE(meeting_id, result_version)
    );
    CREATE INDEX IF NOT EXISTS idx_meeting_memory_batches_meeting
      ON meeting_memory_batches(meeting_id, created_at DESC);

    CREATE TABLE IF NOT EXISTS meeting_memory_candidates (
      id TEXT PRIMARY KEY,
      batch_id TEXT NOT NULL,
      meeting_id TEXT NOT NULL,
      source_event_key TEXT NOT NULL,
      source_event_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      kind TEXT NOT NULL,
      content TEXT NOT NULL,
      importance REAL NOT NULL,
      confidence REAL NOT NULL,
      subject_key TEXT,
      evidence_json TEXT NOT NULL,
      selected INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'ready',
      edit_version INTEGER NOT NULL DEFAULT 1,
      confirmed_memory_id TEXT,
      confirmation_key TEXT,
      confirmation_action TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(meeting_id, source_event_key),
      UNIQUE(confirmation_key)
    );
    CREATE INDEX IF NOT EXISTS idx_meeting_memory_candidates_batch
      ON meeting_memory_candidates(batch_id, status);
    CREATE INDEX IF NOT EXISTS idx_meeting_memory_candidates_memory
      ON meeting_memory_candidates(confirmed_memory_id);

    CREATE TABLE IF NOT EXISTS meeting_memory_candidate_grants (
      candidate_id TEXT NOT NULL,
      assistant_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(candidate_id, assistant_id)
    );

    CREATE TABLE IF NOT EXISTS meeting_memory_grants (
      memory_id TEXT NOT NULL,
      assistant_id TEXT NOT NULL,
      created_at TEXT NOT NULL,
      PRIMARY KEY(memory_id, assistant_id)
    );
    CREATE INDEX IF NOT EXISTS idx_meeting_memory_grants_assistant
      ON meeting_memory_grants(assistant_id, memory_id);

    CREATE TABLE IF NOT EXISTS meeting_memory_sources (
      id TEXT PRIMARY KEY,
      memory_id TEXT NOT NULL,
      meeting_id TEXT NOT NULL,
      source_event_key TEXT NOT NULL,
      source_event_id TEXT NOT NULL,
      event_type TEXT NOT NULL,
      evidence_json TEXT NOT NULL,
      created_at TEXT NOT NULL,
      UNIQUE(memory_id, meeting_id, source_event_key)
    );
    CREATE INDEX IF NOT EXISTS idx_meeting_memory_sources_meeting
      ON meeting_memory_sources(meeting_id, created_at);
    CREATE INDEX IF NOT EXISTS idx_meeting_memory_sources_event
      ON meeting_memory_sources(source_event_id);
  `);
}
