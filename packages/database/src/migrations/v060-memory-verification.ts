import type { Database } from 'better-sqlite3';

/**
 * v5.4 记忆验证三列（版本 60，纯加法）：
 * - verification_status：unverified / confirmed / refuted，默认 unverified；
 * - evidence_json：规则证据数组（消息/文档/笔记引用），可为空；
 * - verified_at：最近一次确认/反驳时间。
 * 旧库升级只加列与索引，既有记忆行为等价于全部 unverified。
 */
export function migrateV060(db: Database): void {
  const columns = db.prepare(`PRAGMA table_info(memories)`).all() as Array<{ name: string }>;
  const hasColumn = (name: string) => columns.some((column) => column.name === name);
  if (!hasColumn('verification_status')) {
    db.exec(
      `ALTER TABLE memories ADD COLUMN verification_status TEXT NOT NULL DEFAULT 'unverified'`,
    );
  }
  if (!hasColumn('evidence_json')) {
    db.exec(`ALTER TABLE memories ADD COLUMN evidence_json TEXT`);
  }
  if (!hasColumn('verified_at')) {
    db.exec(`ALTER TABLE memories ADD COLUMN verified_at TEXT`);
  }
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_memories_verification
       ON memories(verification_status, kind, status)`,
  );
}
