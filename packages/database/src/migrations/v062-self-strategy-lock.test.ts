import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { createDatabase } from '../client';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';
import { migrateV062 } from './v062-self-strategy-lock';

function columns(db: Database.Database, table: string): Set<string> {
  return new Set(
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
      (row) => row.name,
    ),
  );
}

describe('v062 自我策略锁定两列', () => {
  it('新库版本 62，locked/edited_at 就位且默认关闭', () => {
    const db = createDatabase(':memory:');
    expect(LATEST_SCHEMA_VERSION).toBe(62);
    expect(getSchemaVersion(db)).toBe(62);

    const cols = columns(db, 'avatar_self_strategies');
    expect(cols.has('locked')).toBe(true);
    expect(cols.has('edited_at')).toBe(true);

    db.prepare(
      `INSERT INTO avatar_self_strategies
         (self_key, domain, key, statement, confidence, trials, successes, status, created_at, updated_at)
       VALUES ('k', 'timing', 'timing:quiet', '他忙时我先安静。', 0.5, 0, 0, 'active', 't', 't')`,
    ).run();
    const row = db
      .prepare(`SELECT locked, edited_at FROM avatar_self_strategies WHERE self_key = 'k'`)
      .get() as { locked: number; edited_at: string | null };
    expect(row.locked).toBe(0);
    expect(row.edited_at).toBeNull();
    db.close();
  });

  it('重复执行迁移幂等（列已存在不报错）', () => {
    const db = createDatabase(':memory:');
    expect(() => migrateV062(db)).not.toThrow();
    expect(() => migrateV062(db)).not.toThrow();
    db.close();
  });

  it('v61 旧库升级：旧策略默认未锁定，可写入编辑时间', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 61);
    expect(getSchemaVersion(db)).toBe(61);
    db.prepare(
      `INSERT INTO avatar_self_strategies
         (self_key, domain, key, statement, confidence, trials, successes, status, created_at, updated_at)
       VALUES ('k', 'timing', 'timing:quiet', '旧策略', 0.5, 0, 0, 'active', 't', 't')`,
    ).run();

    applyMigrations(db);
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    expect(getSchemaVersion(db)).toBe(62);
    db.prepare(
      `UPDATE avatar_self_strategies SET locked = 1, edited_at = '2026-11-28T00:00:00.000Z'
        WHERE self_key = 'k'`,
    ).run();
    const row = db
      .prepare(`SELECT locked, edited_at, statement FROM avatar_self_strategies WHERE self_key = 'k'`)
      .get() as { locked: number; edited_at: string; statement: string };
    expect(row.locked).toBe(1);
    expect(row.edited_at).toBe('2026-11-28T00:00:00.000Z');
    expect(row.statement).toBe('旧策略');
    db.close();
  });
});
