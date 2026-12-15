import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';
import { migrateV070 } from './v070-story-review';

const at = '2026-12-08T00:00:00.000Z';

describe('v070 故事回顾迁移', () => {
  it('69→70 新增回顾/来源表与部分唯一索引，重复迁移幂等', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 69);
    expect(getSchemaVersion(db)).toBe(69);
    expect(applyMigrations(db, 70).applied).toEqual([70]);
    const tables = new Set((db.prepare(`SELECT name FROM sqlite_master WHERE type='table'`).all() as
      Array<{ name: string }>).map((row) => row.name));
    expect(tables.has('story_reviews')).toBe(true);
    expect(tables.has('story_review_sources')).toBe(true);
    expect(applyMigrations(db, 70).applied).toEqual([]);
    expect(applyMigrations(db, 71).applied).toEqual([71]);
    expect(applyMigrations(db, 72).applied).toEqual([72]);
    expect(applyMigrations(db, 73).applied).toEqual([73]);
    if (LATEST_SCHEMA_VERSION >= 74) {
      expect(applyMigrations(db).applied).toEqual(
        Array.from({ length: LATEST_SCHEMA_VERSION - 74 + 1 }, (_, index) => 74 + index),
      );
    }
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    db.close();
  });

  it('同周仅一个活动草案和一个 confirmed，丢弃/失效后可重新创建', () => {
    const db = new Database(':memory:');
    migrateV070(db);
    const insert = db.prepare(`INSERT INTO story_reviews(
      id,assistant_id,week_key,week_start,week_end,status,created_at,updated_at)
      VALUES(?,?, '2026-12-07','2026-12-07','2026-12-14',?,?,?)`);
    insert.run('r1', 'a', 'draft', at, at);
    expect(() => insert.run('r2', 'a', 'draft', at, at)).toThrow(/UNIQUE/);
    insert.run('r2', 'b', 'draft', at, at);
    insert.run('c1', 'a', 'confirmed', at, at);
    expect(() => insert.run('c2', 'a', 'confirmed', at, at)).toThrow(/UNIQUE/);
    db.prepare(`UPDATE story_reviews SET status='discarded' WHERE id='r1'`).run();
    expect(() => insert.run('r3', 'a', 'draft', at, at)).not.toThrow();
    db.close();
  });

  it('来源按回顾+事件唯一，重复执行不修改既有回顾正文', () => {
    const db = new Database(':memory:');
    migrateV070(db);
    migrateV070(db);
    db.prepare(`INSERT INTO story_reviews(id,assistant_id,week_key,week_start,week_end,
      status,title,content,created_at,updated_at) VALUES('r1','a','2026-12-07',
      '2026-12-07','2026-12-14','confirmed','旧标题','旧正文',?,?)`).run(at, at);
    db.prepare(`INSERT INTO story_review_sources(review_id,event_id,source_key,created_at)
      VALUES('r1','e1','performance:e1',?)`).run(at);
    expect(() => db.prepare(`INSERT INTO story_review_sources(review_id,event_id,source_key,created_at)
      VALUES('r1','e1','performance:e1',?)`).run(at)).toThrow(/UNIQUE/);
    expect((db.prepare(`SELECT content FROM story_reviews WHERE id='r1'`).get() as { content: string }).content)
      .toBe('旧正文');
    db.close();
  });
});
