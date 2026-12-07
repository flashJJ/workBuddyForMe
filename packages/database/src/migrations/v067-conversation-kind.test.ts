import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';

function columns(db: Database.Database, table: string): Set<string> {
  return new Set(
    (db.prepare(`PRAGMA table_info(${table})`).all() as Array<{ name: string }>).map(
      (row) => row.name,
    ),
  );
}

describe('v067 迁移：会话 kind', () => {
  it('全新库：目标 67，conversations.kind 默认 work', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 67);
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(67);
    expect(getSchemaVersion(db)).toBe(67);
    expect(columns(db, 'conversations').has('kind')).toBe(true);

    db.prepare(
      `INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', 't', 't')`,
    ).run();
    db.prepare(
      `INSERT INTO conversations(id, assistant_id, title, created_at, updated_at)
       VALUES ('c1', 'a1', '新会话', 't', 't')`,
    ).run();
    const row = db.prepare(`SELECT kind FROM conversations WHERE id = 'c1'`).get() as {
      kind: string;
    };
    expect(row.kind).toBe('work');
    db.close();
  });

  it('旧库升级：只补 kind 列，旧行回落 work', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 66);
    db.prepare(
      `INSERT INTO assistants(id, name, created_at, updated_at) VALUES ('a1', 'A', 't', 't')`,
    ).run();
    db.prepare(
      `INSERT INTO conversations(id, assistant_id, title, created_at, updated_at)
       VALUES ('c1', 'a1', '旧会话', 't', 't')`,
    ).run();

    const result = applyMigrations(db, 67);
    expect(result.applied).toEqual([67]);
    expect(getSchemaVersion(db)).toBe(67);
    const row = db.prepare(`SELECT kind FROM conversations WHERE id = 'c1'`).get() as {
      kind: string;
    };
    expect(row.kind).toBe('work');
    db.close();
  });
});
