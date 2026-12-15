import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';
import { migrateV069 } from './v069-story-line';

describe('v069 故事线迁移', () => {
  it('68→69 新增事件/线索/迁移表且重复迁移幂等', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 68);
    expect(getSchemaVersion(db)).toBe(68);
    expect(applyMigrations(db, 69).applied).toEqual([69]);
    const tables = new Set((db.prepare(
      `SELECT name FROM sqlite_master WHERE type='table'`,
    ).all() as Array<{ name: string }>).map((row) => row.name));
    expect(tables.has('story_events')).toBe(true);
    expect(tables.has('story_threads')).toBe(true);
    expect(tables.has('story_migrations')).toBe(true);
    expect(applyMigrations(db, 69).applied).toEqual([]);
    expect(applyMigrations(db).applied).toEqual(
      Array.from({ length: LATEST_SCHEMA_VERSION - 70 + 1 }, (_, index) => 70 + index),
    );
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    db.close();
  });

  it('重复执行不改动既有故事事件和其他历史表', () => {
    const db = new Database(':memory:');
    db.exec(`CREATE TABLE memories(id TEXT PRIMARY KEY, content TEXT);
      INSERT INTO memories(id, content) VALUES ('m1', '保留原文');`);
    migrateV069(db);
    db.prepare(`INSERT INTO story_events(
      id,source_type,source_key,source_event_id,event_type,title,occurred_at,created_at,updated_at)
      VALUES ('e1','performance','performance:s1','s1','scene','首演',
        '2020-01-01T00:00:00Z','2020-01-01T00:00:00Z','2020-01-01T00:00:00Z')`).run();
    migrateV069(db);
    expect((db.prepare('SELECT content FROM memories WHERE id=?').get('m1') as { content: string }).content)
      .toBe('保留原文');
    expect((db.prepare('SELECT title FROM story_events WHERE id=?').get('e1') as { title: string }).title)
      .toBe('首演');
    db.close();
  });
});
