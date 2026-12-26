import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';
import { migrateV075 } from './v075-projects';

describe('v075 项目成册（projects + 会话归属列）', () => {
  it('74→75 创建 projects 表并为旧会话补默认值，重复执行幂等', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 74);
    db.pragma('foreign_keys = OFF');
    db.prepare(
      `INSERT INTO conversations
         (id, assistant_id, title, kind, created_at, updated_at)
       VALUES ('c-old', 'a-1', '旧会话', 'work', '2026-01-01 00:00:00', '2026-01-01 00:00:00')`,
    ).run();
    db.pragma('foreign_keys = ON');

    expect(applyMigrations(db, 75).applied).toEqual([75]);
    const row = db
      .prepare('SELECT project_id, pinned, archived_at, title FROM conversations WHERE id = ?')
      .get('c-old');
    expect(row).toEqual({ project_id: null, pinned: 0, archived_at: null, title: '旧会话' });
    const projectCols = (
      db.prepare('PRAGMA table_info(projects)').all() as Array<{ name: string }>
    ).map((col) => col.name);
    expect(projectCols).toEqual(
      expect.arrayContaining([
        'id',
        'name',
        'emoji',
        'color',
        'description',
        'instructions',
        'default_assistant_id',
        'knowledge_base_ids',
        'pinned',
        'archived_at',
        'created_at',
        'updated_at',
      ]),
    );
    expect(
      db
        .prepare(`SELECT name FROM sqlite_master WHERE type='index' AND name='idx_conversations_project'`)
        .get(),
    ).toBeTruthy();
    expect(() => migrateV075(db)).not.toThrow();
    expect(getSchemaVersion(db)).toBe(75);
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(75);
    db.close();
  });
});
