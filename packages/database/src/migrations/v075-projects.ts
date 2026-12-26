import type { Database } from 'better-sqlite3';

function hasColumn(db: Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((row) => row.name === column);
}

/**
 * v7.40 项目成册：projects 表 + conversations 项目归属 / 置顶 / 归档。
 * 纯加法：旧会话默认 project_id=NULL（未分组）、pinned=0、archived_at=NULL。
 */
export function migrateV075(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS projects (
      id TEXT PRIMARY KEY,
      name TEXT NOT NULL,
      emoji TEXT,
      color TEXT,
      description TEXT NOT NULL DEFAULT '',
      instructions TEXT NOT NULL DEFAULT '',
      default_assistant_id TEXT,
      knowledge_base_ids TEXT NOT NULL DEFAULT '[]',
      pinned INTEGER NOT NULL DEFAULT 0,
      archived_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  if (!hasColumn(db, 'conversations', 'project_id')) {
    db.exec(`ALTER TABLE conversations ADD COLUMN project_id TEXT
      REFERENCES projects(id) ON DELETE SET NULL`);
  }
  if (!hasColumn(db, 'conversations', 'pinned')) {
    db.exec('ALTER TABLE conversations ADD COLUMN pinned INTEGER NOT NULL DEFAULT 0');
  }
  if (!hasColumn(db, 'conversations', 'archived_at')) {
    db.exec('ALTER TABLE conversations ADD COLUMN archived_at TEXT');
  }
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_conversations_project
       ON conversations(project_id, kind, last_message_at DESC)`,
  );
}
