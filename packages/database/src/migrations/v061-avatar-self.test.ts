import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { createDatabase } from '../client';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';
import { migrateV061 } from './v061-avatar-self';

const TABLES = [
  'avatar_selves',
  'avatar_self_memories',
  'avatar_self_desires',
  'avatar_self_reflections',
  'avatar_self_strategies',
  'avatar_self_events',
];

const INDEXES = [
  'idx_self_memories_scope',
  'idx_self_memories_recent',
  'idx_self_memories_subject',
  'idx_self_desires_scope',
  'idx_self_reflections_scope',
  'idx_self_strategies_scope',
  'idx_self_events_scope',
];

function tableNames(db: Database.Database): Set<string> {
  return new Set(
    (
      db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
        .all() as Array<{ name: string }>
    ).map((row) => row.name),
  );
}

function indexNames(db: Database.Database): Set<string> {
  return new Set(
    (
      db
        .prepare(`SELECT name FROM sqlite_master WHERE type = 'index'`)
        .all() as Array<{ name: string }>
    ).map((row) => row.name),
  );
}

describe('v061 桌宠自我体系 6 表', () => {
  it('新库版本 61，6 表与索引就位', () => {
    const db = createDatabase(':memory:');
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(61);
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);

    const tables = tableNames(db);
    for (const table of TABLES) expect(tables.has(table)).toBe(true);

    const indexes = indexNames(db);
    for (const index of INDEXES) expect(indexes.has(index)).toBe(true);

    // 既有表不受影响
    expect(tables.has('memories')).toBe(true);
    db.close();
  });

  it('v60 旧库升级：只新增空表，旧记忆原样保留', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 60);
    expect(getSchemaVersion(db)).toBe(60);
    db.prepare(
      `INSERT INTO memories(kind, content, importance, status, created_at, updated_at)
       VALUES('fact', '旧记忆', 0.5, 'active', 't', 't')`,
    ).run();

    applyMigrations(db);
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    const count = db.prepare(`SELECT COUNT(*) AS n FROM memories`).get() as { n: number };
    expect(count.n).toBe(1);
    const selfCount = db.prepare(`SELECT COUNT(*) AS n FROM avatar_selves`).get() as { n: number };
    expect(selfCount.n).toBe(0);
    db.close();
  });

  it('重复执行 v061 幂等', () => {
    const db = createDatabase(':memory:');
    expect(() => migrateV061(db)).not.toThrow();
    expect(() => migrateV061(db)).not.toThrow();
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    db.close();
  });
});
