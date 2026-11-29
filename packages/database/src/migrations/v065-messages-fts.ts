import type { Database } from 'better-sqlite3';

/**
 * v5.14 迁移（版本 65）：消息 FTS5 索引（纯加法 + 派生表）。
 *
 * messages_fts 使用 trigram 分词，支持无空格中文的 3 字以上子串检索；
 * - 用 message_id 关联 messages.id，不依赖 rowid（VACUUM 后仍稳定）；
 * - 触发器维护插入/内容更新/删除；
 * - 存量消息回填；FTS 是派生索引，不入备份，恢复消息时由触发器重建。
 *
 * 重复执行幂等：先删触发器与表，再重建并回填。
 */
export function migrateV065(db: Database): void {
  db.exec('DROP TRIGGER IF EXISTS messages_fts_ai');
  db.exec('DROP TRIGGER IF EXISTS messages_fts_au');
  db.exec('DROP TRIGGER IF EXISTS messages_fts_ad');
  db.exec('DROP TABLE IF EXISTS messages_fts');
  db.exec(`
    CREATE VIRTUAL TABLE messages_fts USING fts5(
      content,
      message_id UNINDEXED,
      tokenize = 'trigram'
    )
  `);
  db.exec(`
    INSERT INTO messages_fts(content, message_id)
    SELECT content, id FROM messages
  `);
  db.exec(`
    CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
      INSERT INTO messages_fts(content, message_id) VALUES (new.content, new.id);
    END
  `);
  db.exec(`
    CREATE TRIGGER messages_fts_au AFTER UPDATE OF content ON messages BEGIN
      DELETE FROM messages_fts WHERE message_id = old.id;
      INSERT INTO messages_fts(content, message_id) VALUES (new.content, new.id);
    END
  `);
  db.exec(`
    CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
      DELETE FROM messages_fts WHERE message_id = old.id;
    END
  `);
}
