import type { Database } from 'better-sqlite3';

function hasColumn(db: Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((row) => row.name === column);
}

/** v7.3：会议级单库授权、最小知识来源与工具调用元数据（纯加法）。 */
export function migrateV073(db: Database): void {
  if (!hasColumn(db, 'meeting_messages', 'knowledge_refs_json')) {
    db.exec(`ALTER TABLE meeting_messages
      ADD COLUMN knowledge_refs_json TEXT NOT NULL DEFAULT '[]'`);
  }
  db.exec(`
    CREATE TABLE IF NOT EXISTS meeting_capability_grants (
      meeting_id TEXT PRIMARY KEY,
      knowledge_base_id TEXT,
      enabled INTEGER NOT NULL DEFAULT 0,
      grant_version INTEGER NOT NULL DEFAULT 0,
      updated_at TEXT NOT NULL
    );
    INSERT OR IGNORE INTO meeting_capability_grants(
      meeting_id, knowledge_base_id, enabled, grant_version, updated_at)
      SELECT id, NULL, 0, 0, COALESCE(finished_at, created_at) FROM meetings;

    CREATE TABLE IF NOT EXISTS meeting_tool_calls (
      id TEXT PRIMARY KEY,
      meeting_id TEXT NOT NULL,
      speaker_id TEXT NOT NULL,
      turn_id TEXT,
      revision INTEGER,
      call_id TEXT,
      tool_name TEXT NOT NULL,
      grant_version INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL,
      reason_code TEXT,
      result_count INTEGER,
      output_bytes INTEGER,
      created_at TEXT NOT NULL
    );
    CREATE INDEX IF NOT EXISTS idx_meeting_tool_calls_meeting
      ON meeting_tool_calls(meeting_id, created_at DESC);
    CREATE INDEX IF NOT EXISTS idx_meeting_tool_calls_turn
      ON meeting_tool_calls(turn_id, created_at);
  `);
}
