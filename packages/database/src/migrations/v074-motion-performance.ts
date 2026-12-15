import type { Database } from 'better-sqlite3';

function hasColumn(db: Database, table: string, column: string): boolean {
  const rows = db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>;
  return rows.some((row) => row.name === column);
}

/**
 * v074：统一动作目录的 additive 元数据。
 * 旧列和旧行语义不变；performance_json 缺省 '{}'，由读取端逐字段保守回落。
 * 本迁移不判断许可、rig 或评审状态，也不搬运动作二进制。
 */
export function migrateV074(db: Database): void {
  const table = db
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='motion_assets'")
    .get();
  if (!table) return;

  if (!hasColumn(db, 'motion_assets', 'canonical_id')) {
    db.exec('ALTER TABLE motion_assets ADD COLUMN canonical_id TEXT');
  }
  if (!hasColumn(db, 'motion_assets', 'checksum')) {
    db.exec('ALTER TABLE motion_assets ADD COLUMN checksum TEXT');
  }
  if (!hasColumn(db, 'motion_assets', 'performance_json')) {
    db.exec(`ALTER TABLE motion_assets
      ADD COLUMN performance_json TEXT NOT NULL DEFAULT '{}'`);
  }
  if (!hasColumn(db, 'motion_assets', 'updated_at')) {
    db.exec('ALTER TABLE motion_assets ADD COLUMN updated_at TEXT');
  }

  db.exec(`
    UPDATE motion_assets SET canonical_id = NULL
      WHERE canonical_id IS NOT NULL AND trim(canonical_id) = '';
    UPDATE motion_assets SET canonical_id = 'vrma:' || id WHERE canonical_id IS NULL;
    UPDATE motion_assets SET updated_at = created_at WHERE updated_at IS NULL;
  `);

  // 正常 v073 库没有 canonical_id，回填自主键，必然唯一。人工半迁移/脏数据若已冲突，
  // 不阻断整个数据库启动；保留原值，由目录解析按歧义 fail closed，后续管理工具消歧。
  const duplicate = db.prepare(`SELECT canonical_id FROM motion_assets
    WHERE canonical_id IS NOT NULL
    GROUP BY canonical_id HAVING COUNT(*) > 1 LIMIT 1`).get();
  if (!duplicate) {
    db.exec(`CREATE UNIQUE INDEX IF NOT EXISTS idx_motion_assets_canonical_id
      ON motion_assets(canonical_id) WHERE canonical_id IS NOT NULL`);
  }
}
