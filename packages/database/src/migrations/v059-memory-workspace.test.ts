import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { createDatabase } from '../client';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';

describe('v059 虚拟记忆工作区', () => {
  it('迁移后 v060 为最新，v059 六张表与索引存在', () => {
    const db = createDatabase(':memory:');
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(59);
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);

    const tables = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type IN ('table','virtual table')
         AND name LIKE 'memory_workspace_%'`,
      )
      .all() as Array<{ name: string }>;
    expect(tables.map((row) => row.name)).toEqual(
      expect.arrayContaining([
        'memory_workspace_nodes',
        'memory_workspace_revisions',
        'memory_workspace_links',
        'memory_workspace_fts',
        'memory_workspace_events',
        'memory_workspace_reviews',
      ]),
    );

    const indexes = db
      .prepare(
        `SELECT name FROM sqlite_master WHERE type='index'
         AND name LIKE 'idx_workspace_%'`,
      )
      .all();
    expect(indexes.length).toBeGreaterThanOrEqual(7);
    db.close();
  });

  it('v58 旧库升级后保留旧表，工作区表可用', () => {
    const db = new Database(':memory:');
    db.pragma('foreign_keys = ON');
    applyMigrations(db, 58);
    expect(getSchemaVersion(db)).toBe(58);

    applyMigrations(db);
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    expect(
      (db.prepare('SELECT COUNT(*) AS n FROM memory_workspace_nodes').get() as { n: number }).n,
    ).toBe(0);
    db.close();
  });
});
