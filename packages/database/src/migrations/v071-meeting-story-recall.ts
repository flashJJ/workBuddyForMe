import type { Database } from 'better-sqlite3';

function hasColumn(db: Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((row) => row.name === column);
}

/**
 * v7.1：会议按需故事回忆开关与消息来源引用（纯加法）。
 * 故事回忆默认关闭，不能沿用长期记忆 read_enabled 的新会议默认值。
 * story_refs_json 只保存来源 ID/周次等最小元数据，不保存故事正文。
 */
export function migrateV071(db: Database): void {
  if (!hasColumn(db, 'meeting_memory_settings', 'story_recall_enabled')) {
    db.exec(`ALTER TABLE meeting_memory_settings
      ADD COLUMN story_recall_enabled INTEGER NOT NULL DEFAULT 0`);
  }
  if (!hasColumn(db, 'meeting_messages', 'story_refs_json')) {
    db.exec(`ALTER TABLE meeting_messages
      ADD COLUMN story_refs_json TEXT NOT NULL DEFAULT '[]'`);
  }
}
