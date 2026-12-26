import type { Database } from 'better-sqlite3';

function hasColumn(db: Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((row) => row.name === column);
}

/**
 * v7.42 项目工作目录绑定：projects 增加可空 working_directory（纯加法）。
 * 旧项目默认 NULL（未绑定）；不建索引（不参与全局搜索）。
 */
export function migrateV076(db: Database): void {
  if (!hasColumn(db, 'projects', 'working_directory')) {
    db.exec('ALTER TABLE projects ADD COLUMN working_directory TEXT');
  }
}
