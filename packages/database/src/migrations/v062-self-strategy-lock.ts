import type { Database } from 'better-sqlite3';

/**
 * v5.9 自我二期迁移（版本 62，纯加法）：
 * - avatar_self_strategies.locked：用户改过文案后，反思 hints 不再覆盖 statement；
 * - avatar_self_strategies.edited_at：最后一次用户编辑时间（面板展示）。
 *
 * 不新增表、不改既有列语义；旧库升级仅加两列，无数据回填。
 */

const STRATEGY_TABLE = 'avatar_self_strategies';

function hasColumn(db: Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((row) => row.name === column);
}

/** SQLite 的 ADD COLUMN 不支持 IF NOT EXISTS，按列探测保证重复执行幂等 */
export function migrateV062(db: Database): void {
  if (!hasColumn(db, STRATEGY_TABLE, 'locked')) {
    db.exec(`ALTER TABLE ${STRATEGY_TABLE} ADD COLUMN locked INTEGER NOT NULL DEFAULT 0`);
  }
  if (!hasColumn(db, STRATEGY_TABLE, 'edited_at')) {
    db.exec(`ALTER TABLE ${STRATEGY_TABLE} ADD COLUMN edited_at TEXT`);
  }
}
