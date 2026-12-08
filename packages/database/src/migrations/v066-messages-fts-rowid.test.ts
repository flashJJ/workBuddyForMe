import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';

function createV65Database(): Database.Database {
  const db = new Database(':memory:');
  applyMigrations(db, 65);
  db.prepare(
    `INSERT INTO assistants(id,name,created_at,updated_at) VALUES('a1','助手','t','t')`,
  ).run();
  db.prepare(
    `INSERT INTO conversations(id,assistant_id,created_at,updated_at) VALUES('c1','a1','t','t')`,
  ).run();
  db.prepare(
    `INSERT INTO messages(id,conversation_id,role,content,created_at)
     VALUES('m1','c1','user','上次那个登录报错是怎么修的','2026-11-01T00:00:00.000Z')`,
  ).run();
  return db;
}

function matchIds(db: Database.Database, query: string): string[] {
  const rows = db
    .prepare(
      `SELECT m.id AS id
         FROM messages_fts
         JOIN messages m ON m.rowid = messages_fts.rowid
        WHERE messages_fts MATCH ?
        ORDER BY id`,
    )
    .all(query) as Array<{ id: string }>;
  return rows.map((row) => row.id);
}

describe('v066 消息 FTS 改 external content + rowid', () => {
  it('从 v65 升级：回填可查，插入/更新/删除由触发器同步', () => {
    const db = createV65Database();
    applyMigrations(db);
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);

    expect(matchIds(db, '"登录报错"')).toEqual(['m1']);

    db.prepare(
      `INSERT INTO messages(id,conversation_id,role,content,created_at)
       VALUES('m2','c1','assistant','今天天气不错，出去走走','2026-11-02T00:00:00.000Z')`,
    ).run();
    expect(matchIds(db, '"天气不错"')).toEqual(['m2']);

    db.prepare(`UPDATE messages SET content = ? WHERE id = 'm1'`).run('token 过期，重新登录就好');
    expect(matchIds(db, '"登录报错"')).toEqual([]);
    expect(matchIds(db, '"重新登录"')).toEqual(['m1']);

    db.prepare(`DELETE FROM messages WHERE id = 'm2'`).run();
    expect(matchIds(db, '"天气不错"')).toEqual([]);
    db.close();
  });

  it('批量删除消息不再残留索引行', () => {
    const db = createV65Database();
    const insert = db.prepare(
      `INSERT INTO messages(id,conversation_id,role,content,created_at)
       VALUES(?, 'c1', 'user', ?, '2026-11-02T00:00:00.000Z')`,
    );
    const seed = db.transaction(() => {
      for (let index = 0; index < 1000; index += 1) {
        insert.run(`bulk-${index}`, `部署失败要回滚 ${index}`);
      }
    });
    seed();
    applyMigrations(db);

    expect(matchIds(db, '"部署失败"').length).toBe(1000);
    db.prepare(`DELETE FROM messages WHERE id LIKE 'bulk-%'`).run();
    expect(matchIds(db, '"部署失败"')).toEqual([]);
    db.close();
  });
});
