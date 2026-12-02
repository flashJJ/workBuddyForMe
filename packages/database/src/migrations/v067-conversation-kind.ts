import type { Database } from 'better-sqlite3';

/**
 * v6.3 M4：会话两态（工作台 / 私聊）。
 *
 * 纯加法：旧会话默认 work，不重建表；索引服务「工作台只列 work」的列表查询。
 */
export function migrateV067(db: Database): void {
  const columns = db.prepare(`PRAGMA table_info(conversations)`).all() as Array<{ name: string }>;
  if (!columns.some((column) => column.name === 'kind')) {
    db.exec(`ALTER TABLE conversations ADD COLUMN kind TEXT NOT NULL DEFAULT 'work'`);
  }
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_conversations_kind
       ON conversations(kind, last_message_at DESC)`,
  );
}
