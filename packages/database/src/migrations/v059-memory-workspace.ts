import type { Database } from 'better-sqlite3';
import { normalizeForFtsIndex } from '../fts-tokenize';

/**
 * v5.3 虚拟记忆工作区迁移（版本 59，纯加法）：
 * - nodes / revisions / links / fts / events / reviews 六张表；
 * - 工作区是数据库虚拟层，不产生真实文件；事实层 memories 保持不变；
 * - 旧库升级只新增空表与索引；FTS 为空时按现有节点回填；
 * - 工作区事件不复用 memory_events（其 memory_id 非空，指向结构化记忆）。
 */
export function migrateV059(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_workspace_nodes (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assistant_id TEXT NOT NULL,
      path TEXT NOT NULL,
      title TEXT NOT NULL,
      kind TEXT NOT NULL DEFAULT 'page',
      content TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      version INTEGER NOT NULL DEFAULT 1,
      status TEXT NOT NULL DEFAULT 'active',
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      last_indexed_at TEXT,
      UNIQUE(assistant_id, path)
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_workspace_revisions (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      node_id INTEGER NOT NULL,
      version INTEGER NOT NULL,
      content TEXT NOT NULL,
      content_hash TEXT NOT NULL,
      actor TEXT NOT NULL,
      run_id TEXT,
      created_at TEXT NOT NULL,
      UNIQUE(node_id, version)
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_workspace_links (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      from_node_id INTEGER NOT NULL,
      to_path TEXT NOT NULL,
      relation TEXT NOT NULL DEFAULT 'wiki',
      created_at TEXT NOT NULL,
      UNIQUE(from_node_id, to_path, relation)
    )
  `);
  db.exec(`
    CREATE VIRTUAL TABLE IF NOT EXISTS memory_workspace_fts USING fts5(
      content,
      node_id UNINDEXED,
      tokenize = 'unicode61'
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_workspace_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assistant_id TEXT NOT NULL,
      node_id INTEGER,
      path TEXT,
      action TEXT NOT NULL,
      actor TEXT NOT NULL,
      run_id TEXT,
      before_json TEXT,
      after_json TEXT,
      created_at TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS memory_workspace_reviews (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      assistant_id TEXT NOT NULL,
      action TEXT NOT NULL,
      path TEXT,
      payload_json TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending',
      created_at TEXT NOT NULL,
      expires_at TEXT,
      resolved_at TEXT,
      resolved_by TEXT
    )
  `);

  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_workspace_nodes_assistant
       ON memory_workspace_nodes(assistant_id, status)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_workspace_revisions_node
       ON memory_workspace_revisions(node_id, version DESC)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_workspace_links_from
       ON memory_workspace_links(from_node_id)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_workspace_links_to
       ON memory_workspace_links(to_path)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_workspace_events_assistant
       ON memory_workspace_events(assistant_id, created_at DESC)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_workspace_events_node
       ON memory_workspace_events(node_id, created_at DESC)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_workspace_reviews_pending
       ON memory_workspace_reviews(assistant_id, status)`,
  );

  backfillWorkspaceFts(db);
}

/** 只在 FTS 为空时回填，避免重复迁移/重启造成重复索引 */
function backfillWorkspaceFts(db: Database): void {
  const existing = (db.prepare(`SELECT COUNT(*) AS n FROM memory_workspace_fts`).get() as {
    n: number;
  }).n;
  if (existing > 0) return;
  const rows = db
    .prepare(
      `SELECT id, content FROM memory_workspace_nodes
       WHERE status = 'active' ORDER BY id`,
    )
    .all() as Array<{ id: number; content: string }>;
  if (rows.length === 0) return;
  const insert = db.prepare(
    `INSERT INTO memory_workspace_fts(content, node_id) VALUES (?, ?)`,
  );
  const run = db.transaction((items: Array<{ id: number; content: string }>) => {
    for (const row of items) insert.run(normalizeForFtsIndex(row.content), row.id);
  });
  run(rows);
}
