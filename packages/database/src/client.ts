import Database from 'better-sqlite3';
import type { Database as DatabaseInstance } from 'better-sqlite3';
import * as sqliteVec from 'sqlite-vec';
import { ensureDataDirs, getDatabasePath } from '@wbfm/config';
import { applyMigrations, LATEST_SCHEMA_VERSION } from './migrations/runner';
import { migrateV066 } from './migrations/v066-messages-fts-rowid';

export type { DatabaseInstance };

/**
 * 消息 FTS 派生索引自愈：迁移只跑一次，索引表或触发器被误删后不会自动补。
 * 这里在启动时检查，缺失就重跑 v066（drop + 重建 + 回填，本身幂等）。
 * 不修的话，触发器仍在而表缺失会让消息写入直接失败。
 */
export function ensureMessagesFts(db: DatabaseInstance): void {
  const row = db
    .prepare(
      `SELECT
         (SELECT COUNT(*) FROM sqlite_master WHERE type = 'table' AND name = 'messages_fts') AS has_table,
         (SELECT COUNT(*) FROM sqlite_master WHERE type = 'trigger' AND name = 'messages_fts_ai') AS has_trigger`,
    )
    .get() as { has_table: number; has_trigger: number };
  if (row.has_table > 0 && row.has_trigger > 0) return;
  migrateV066(db);
}

/** 创建一个已配置 pragma、向量扩展与迁移的数据库实例（测试可用 :memory:） */
export function createDatabase(filename = ':memory:'): DatabaseInstance {
  const db = new Database(filename);
  db.pragma('journal_mode = WAL');
  db.pragma('foreign_keys = ON');
  db.pragma('busy_timeout = 5000');
  sqliteVec.load(db);
  const schemaVersion = db.pragma('user_version', { simple: true }) as number;
  if (schemaVersion > LATEST_SCHEMA_VERSION) {
    db.close();
    throw new Error(
      `数据库版本（${schemaVersion}）高于当前应用支持的版本（${LATEST_SCHEMA_VERSION}），请升级应用后再打开`,
    );
  }
  applyMigrations(db);
  ensureMessagesFts(db);
  return db;
}

let singleton: DatabaseInstance | null = null;

/** 初始化默认文件数据库单例（数据根来自 @wbfm/config） */
export function initDatabase(): DatabaseInstance {
  if (singleton) return singleton;
  ensureDataDirs();
  singleton = createDatabase(getDatabasePath());
  return singleton;
}

export function getDatabase(): DatabaseInstance {
  if (!singleton) throw new Error('数据库尚未初始化，请先调用 initDatabase()');
  return singleton;
}

export function closeDatabase(): void {
  singleton?.close();
  singleton = null;
}
