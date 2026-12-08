import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { ensureMessagesFts } from '../client';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';

function createV64Database(): Database.Database {
  const db = new Database(':memory:');
  applyMigrations(db, 64);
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

describe('v065 消息 FTS5 trigram 索引', () => {
  it('存量回填可查；插入/更新/删除由触发器同步', () => {
    const db = createV64Database();
    applyMigrations(db);
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);

    // 存量回填：3 字以上中文子串可命中
    expect(matchIds(db, '"登录报错"')).toEqual(['m1']);

    // 新增消息：触发器立即写入
    db.prepare(
      `INSERT INTO messages(id,conversation_id,role,content,created_at)
       VALUES('m2','c1','assistant','今天天气不错，出去走走','2026-11-02T00:00:00.000Z')`,
    ).run();
    expect(matchIds(db, '"天气不错"')).toEqual(['m2']);

    // 更新内容：旧 3-gram 失效，新 3-gram 生效
    db.prepare(`UPDATE messages SET content = ? WHERE id = 'm1'`).run('token 过期，重新登录就好');
    expect(matchIds(db, '"登录报错"')).toEqual([]);
    expect(matchIds(db, '"重新登录"')).toEqual(['m1']);

    // 删除消息：索引同步清理
    db.prepare(`DELETE FROM messages WHERE id = 'm2'`).run();
    expect(matchIds(db, '"天气不错"')).toEqual([]);
    db.close();
  });

  it('2 字查询不进 FTS（trigram 限制），由上层 2-gram 保底', () => {
    const db = createV64Database();
    applyMigrations(db);
    expect(matchIds(db, '"登录"')).toEqual([]);
    db.close();
  });

  it('索引表或触发器缺失时启动自愈重建，写入不再报错', () => {
    const db = createV64Database();
    applyMigrations(db);
    db.exec('DROP TABLE messages_fts');
    ensureMessagesFts(db);
    expect(matchIds(db, '"登录报错"')).toEqual(['m1']);

    db.exec('DROP TRIGGER messages_fts_ai');
    ensureMessagesFts(db);
    db.prepare(
      `INSERT INTO messages(id,conversation_id,role,content,created_at)
       VALUES('m3','c1','assistant','今天天气不错，出去走走','2026-11-03T00:00:00.000Z')`,
    ).run();
    expect(matchIds(db, '"天气不错"')).toEqual(['m3']);
    db.close();
  });
});
