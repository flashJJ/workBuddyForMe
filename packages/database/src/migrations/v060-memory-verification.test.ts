import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { createDatabase } from '../client';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';
import { migrateV060 } from './v060-memory-verification';

function columns(db: Database.Database, table: string): Set<string> {
  return new Set(
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
      (row) => row.name,
    ),
  );
}

describe('v060 记忆验证三列', () => {
  it('新库版本 60，三列与索引就位', () => {
    const db = createDatabase(':memory:');
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(60);
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);

    const cols = columns(db, 'memories');
    expect(cols.has('verification_status')).toBe(true);
    expect(cols.has('evidence_json')).toBe(true);
    expect(cols.has('verified_at')).toBe(true);

    const indexes = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type = 'index'
           AND name = 'idx_memories_verification'`,
      )
      .all();
    expect(indexes).toHaveLength(1);
    db.close();
  });

  it('v59 旧库升级：旧记忆默认 unverified，三列可写', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 59);
    expect(getSchemaVersion(db)).toBe(59);
    db.prepare(
      `INSERT INTO memories(kind, content, importance, status, created_at, updated_at)
       VALUES('fact', '旧记忆', 0.5, 'active', 't', 't')`,
    ).run();

    applyMigrations(db);
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    const row = db
      .prepare(
        `SELECT verification_status AS status, evidence_json AS evidence, verified_at AS verifiedAt
           FROM memories LIMIT 1`,
      )
      .get() as { status: string; evidence: string | null; verifiedAt: string | null };
    expect(row).toEqual({ status: 'unverified', evidence: null, verifiedAt: null });

    db.prepare(
      `UPDATE memories SET verification_status = 'confirmed',
         evidence_json = '[{"type":"message","refId":"m1"}]', verified_at = 't2'`,
    ).run();
    const updated = db
      .prepare(
        `SELECT verification_status AS status, evidence_json AS evidence, verified_at AS verifiedAt
           FROM memories LIMIT 1`,
      )
      .get() as { status: string; evidence: string; verifiedAt: string };
    expect(updated.status).toBe('confirmed');
    expect(JSON.parse(updated.evidence)).toHaveLength(1);
    expect(updated.verifiedAt).toBe('t2');
    db.close();
  });

  it('重复执行 v060 幂等，不重复加列', () => {
    const db = createDatabase(':memory:');
    expect(() => migrateV060(db)).not.toThrow();
    expect(() => migrateV060(db)).not.toThrow();
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    db.close();
  });
});
