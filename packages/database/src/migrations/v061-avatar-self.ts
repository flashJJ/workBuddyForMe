import type { Database } from 'better-sqlite3';

/**
 * v5.8 桌宠自我体系迁移（版本 61，纯加法）：
 * - avatar_selves：一个形象一份自我档案（self_key = settings.avatarModelId）；
 * - avatar_self_memories：第一人称自传体记忆（经历/感受/承诺/边界/信念）；
 * - avatar_self_desires：心愿与意图；
 * - avatar_self_reflections：反思与叙事版本；
 * - avatar_self_strategies：自学习策略与置信度；
 * - avatar_self_events：审计。
 *
 * 不修改 memories 等既有表；旧库升级只新增空表与索引，无数据回填。
 */
export function migrateV061(db: Database): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS avatar_selves (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      self_key TEXT NOT NULL UNIQUE,
      display_name TEXT NOT NULL,
      self_reference TEXT,
      origin TEXT,
      narrative TEXT NOT NULL DEFAULT '',
      narrative_version INTEGER NOT NULL DEFAULT 1,
      traits_json TEXT NOT NULL DEFAULT '[]',
      likes_json TEXT NOT NULL DEFAULT '[]',
      dislikes_json TEXT NOT NULL DEFAULT '[]',
      boundaries_json TEXT NOT NULL DEFAULT '[]',
      status TEXT NOT NULL DEFAULT 'active',
      origin_story_at TEXT,
      last_reflected_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS avatar_self_memories (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      self_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      content TEXT NOT NULL,
      importance REAL NOT NULL DEFAULT 0.5,
      confidence REAL NOT NULL DEFAULT 0.6,
      status TEXT NOT NULL DEFAULT 'active',
      source TEXT NOT NULL,
      source_conversation_id TEXT,
      source_message_id TEXT,
      subject_key TEXT,
      occurred_at TEXT,
      recall_count INTEGER NOT NULL DEFAULT 0,
      last_recalled_at TEXT,
      review_required INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS avatar_self_desires (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      self_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      content TEXT NOT NULL,
      intensity REAL NOT NULL DEFAULT 0.5,
      status TEXT NOT NULL DEFAULT 'open',
      source TEXT NOT NULL,
      origin_memory_id INTEGER,
      cooldown_until TEXT,
      expires_at TEXT,
      last_acted_at TEXT,
      act_count INTEGER NOT NULL DEFAULT 0,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS avatar_self_reflections (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      self_key TEXT NOT NULL,
      kind TEXT NOT NULL,
      summary TEXT NOT NULL,
      narrative_before TEXT,
      narrative_after TEXT NOT NULL,
      narrative_version INTEGER NOT NULL,
      status TEXT NOT NULL DEFAULT 'applied',
      memory_count INTEGER NOT NULL DEFAULT 0,
      watermark_memory_id INTEGER,
      created_at TEXT NOT NULL
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS avatar_self_strategies (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      self_key TEXT NOT NULL,
      domain TEXT NOT NULL,
      key TEXT NOT NULL,
      statement TEXT NOT NULL,
      confidence REAL NOT NULL DEFAULT 0.5,
      trials INTEGER NOT NULL DEFAULT 0,
      successes INTEGER NOT NULL DEFAULT 0,
      status TEXT NOT NULL DEFAULT 'active',
      last_used_at TEXT,
      last_outcome_at TEXT,
      created_at TEXT NOT NULL,
      updated_at TEXT NOT NULL,
      UNIQUE(self_key, domain, key)
    )
  `);
  db.exec(`
    CREATE TABLE IF NOT EXISTS avatar_self_events (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      self_key TEXT NOT NULL,
      actor TEXT NOT NULL,
      action TEXT NOT NULL,
      target_kind TEXT,
      target_id TEXT,
      summary TEXT,
      created_at TEXT NOT NULL
    )
  `);

  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_self_memories_scope
       ON avatar_self_memories(self_key, status, importance DESC)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_self_memories_recent
       ON avatar_self_memories(self_key, created_at DESC)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_self_memories_subject
       ON avatar_self_memories(self_key, subject_key)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_self_desires_scope
       ON avatar_self_desires(self_key, status, intensity DESC)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_self_reflections_scope
       ON avatar_self_reflections(self_key, created_at DESC)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_self_strategies_scope
       ON avatar_self_strategies(self_key, status, confidence DESC)`,
  );
  db.exec(
    `CREATE INDEX IF NOT EXISTS idx_self_events_scope
       ON avatar_self_events(self_key, created_at DESC)`,
  );
}
