import type { Database } from 'better-sqlite3';

/**
 * v5.10 纪念日迁移（版本 63，纯加法）：
 * - avatar_self_dates：她记得的日子（生日/纪念日/自定义），公历按月重复；
 * - last_announced_on 记录最近一次提醒对应的发生日，用于同一年去重；
 * - 不修改既有自我表，旧库升级只新增空表与索引。
 */
export function migrateV063(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS avatar_self_dates (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      self_key TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'custom',
      title TEXT NOT NULL,
      month INTEGER NOT NULL,
      day INTEGER NOT NULL,
      year INTEGER,
      lead_days INTEGER NOT NULL DEFAULT 1,
      enabled INTEGER NOT NULL DEFAULT 1,
      last_announced_on TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_self_dates_scope
       ON avatar_self_dates(self_key, enabled, month, day)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_self_dates_kind
       ON avatar_self_dates(self_key, kind)`,
  );
}
