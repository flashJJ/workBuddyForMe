import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { createDatabase } from '../client';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';
import { migrateV063 } from './v063-self-dates';

function columns(db: Database.Database, table: string): Set<string> {
  return new Set(
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
      (row) => row.name,
    ),
  );
}

describe('v063 自我纪念日', () => {
  it('新库版本 63，avatar_self_dates 列与索引就位', () => {
    const db = createDatabase(':memory:');
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(63);
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);

    const cols = columns(db, 'avatar_self_dates');
    expect([...cols].sort()).toEqual([
      'created_at',
      'day',
      'enabled',
      'id',
      'kind',
      'last_announced_on',
      'lead_days',
      'month',
      'self_key',
      'title',
      'updated_at',
      'year',
    ]);

    db.prepare(
      `INSERT INTO avatar_self_dates
         (self_key, kind, title, month, day, year, lead_days, enabled, created_at, updated_at)
       VALUES ('m1', 'birthday', '她的生日', 12, 1, 2024, 1, 1, '2026-11-28', '2026-11-28')`,
    ).run();
    const row = db
      .prepare(`SELECT title, year, lead_days, enabled, last_announced_on FROM avatar_self_dates`)
      .get() as {
      title: string;
      year: number;
      lead_days: number;
      enabled: number;
      last_announced_on: string | null;
    };
    expect(row).toEqual({
      title: '她的生日',
      year: 2024,
      lead_days: 1,
      enabled: 1,
      last_announced_on: null,
    });

    const indexes = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='index' AND tbl_name='avatar_self_dates'`)
      .all() as Array<{ name: string }>;
    const names = indexes.map((item) => item.name);
    expect(names).toContain('idx_self_dates_scope');
    expect(names).toContain('idx_self_dates_kind');
    db.close();
  });

  it('重复执行幂等；v62 旧库升级只新增空表', () => {
    const db = createDatabase(':memory:');
    expect(() => migrateV063(db)).not.toThrow();
    expect(() => migrateV063(db)).not.toThrow();

    const old = new Database(':memory:');
    applyMigrations(old, 62);
    expect(getSchemaVersion(old)).toBe(62);
    expect(applyMigrations(old).applied).toEqual(
      Array.from({ length: LATEST_SCHEMA_VERSION - 63 + 1 }, (_, index) => 63 + index),
    );
    expect(getSchemaVersion(old)).toBe(LATEST_SCHEMA_VERSION);
    const count = old
      .prepare(`SELECT COUNT(*) AS n FROM avatar_self_dates`)
      .get() as { n: number };
    expect(count.n).toBe(0);
    old.close();
    db.close();
  });
});
