import type { Database } from 'better-sqlite3';

/**
 * v7.2：会议请求幂等与 turn 运行记录。
 * 这两张表是可重建的运行态，不进入会议消息/记忆备份；只增表，不改历史转录。
 */
export function migrateV072(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS meeting_turn_requests (
      meeting_id        TEXT NOT NULL,
      client_request_id TEXT NOT NULL,
      request_hash      TEXT NOT NULL,
      state             TEXT NOT NULL DEFAULT 'processing',
      result_json       TEXT,
      turn_id           TEXT,
      created_at        TEXT NOT NULL,
      updated_at        TEXT NOT NULL,
      PRIMARY KEY (meeting_id, client_request_id)
    );
    CREATE INDEX IF NOT EXISTS idx_meeting_requests_expiry
      ON meeting_turn_requests(updated_at);

    CREATE TABLE IF NOT EXISTS meeting_turns (
      id             TEXT PRIMARY KEY,
      meeting_id     TEXT NOT NULL,
      revision       INTEGER NOT NULL,
      request_key    TEXT,
      state          TEXT NOT NULL DEFAULT 'running',
      started_at     TEXT NOT NULL,
      ended_at       TEXT,
      updated_at     TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_meeting_turns_meeting
      ON meeting_turns(meeting_id, revision DESC);
    CREATE INDEX IF NOT EXISTS idx_meeting_turns_running
      ON meeting_turns(state, started_at);
  `);
}
