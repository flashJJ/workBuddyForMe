import type { Database } from 'better-sqlite3';

/**
 * v5.21 迁移（版本 66）：消息 FTS 改为 external content + rowid。
 *
 * v065 用 `message_id UNINDEXED` 列定位索引行；FTS5 无法给该列建索引，
 * 删除/更新只能全表扫描，删长会话会阻塞写事务。
 *
 * 本版改为 FTS5 external content：
 * - 索引不复制正文，查询时按 rowid 回读 messages.content；
 * - 触发器用 `'delete'` 命令按 rowid 精确删除，单条 O(1)；
 * - 不回写 message_id，检索时 JOIN messages m ON m.rowid = messages_fts.rowid。
 *
 * 注意：external content 依赖 messages.rowid 稳定。应用不做 VACUUM；
 * 若未来引入 VACUUM，需要先重建本索引。重复执行幂等：先删触发器与表，再重建回填。
 */
export function migrateV066(db: Database): void {
  db.exec('DROP TRIGGER IF EXISTS messages_fts_ai');
  db.exec('DROP TRIGGER IF EXISTS messages_fts_au');
  db.exec('DROP TRIGGER IF EXISTS messages_fts_ad');
  db.exec('DROP TABLE IF EXISTS messages_fts');
  db.exec(`
    CREATE VIRTUAL TABLE messages_fts USING fts5(
      content,
      content = 'messages',
      content_rowid = 'rowid',
      tokenize = 'trigram'
    )
  `);
  db.exec(`
    INSERT INTO messages_fts(rowid, content)
    SELECT rowid, content FROM messages
  `);
  db.exec(`
    CREATE TRIGGER messages_fts_ai AFTER INSERT ON messages BEGIN
      INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
    END
  `);
  db.exec(`
    CREATE TRIGGER messages_fts_au AFTER UPDATE OF content ON messages BEGIN
      INSERT INTO messages_fts(messages_fts, rowid, content)
      VALUES ('delete', old.rowid, old.content);
      INSERT INTO messages_fts(rowid, content) VALUES (new.rowid, new.content);
    END
  `);
  db.exec(`
    CREATE TRIGGER messages_fts_ad AFTER DELETE ON messages BEGIN
      INSERT INTO messages_fts(messages_fts, rowid, content)
      VALUES ('delete', old.rowid, old.content);
    END
  `);
}
