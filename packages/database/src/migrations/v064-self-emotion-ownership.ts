import type { Database } from 'better-sqlite3';
import { emotionStateSchema, DEFAULT_AVATAR_MODEL_ID, type EmotionState } from '@wbfm/shared/schemas';
import {
  RECENT_EMOTION_EVENTS_LIMIT,
  RELATIONSHIP_INTIMACY_WEIGHT,
  RELATIONSHIP_TRUST_WEIGHT,
} from '@wbfm/shared/constants';

/**
 * v5.13 迁移（版本 64）：情绪/关系/里程碑归属从助手改为形象（selfKey）。
 *
 * 三张表都从 assistant_id 归属改为 self_key 归属：
 * - self_emotion_states：每形象一行，替代 assistant_emotion_states；
 * - emotion_events：self_key 归属，assistant_id 降为来源（可空、删助手置空）；
 * - relationship_milestones：self_key 归属，assistant_id 降为来源，同 key 取最早。
 *
 * 旧库多助手各有一份状态，合并规则见 v5.13 spec §2.2：取复合分最高的一条，
 * highestLevelEver/levelFloor 取最大，recentEvents 合并截断。
 * 全部重建步骤可重复执行（先检查旧列是否存在）。
 */

interface StateRow {
  state_json: string;
  updated_at: string;
}

interface TableInfoRow {
  name: string;
}

function tableColumns(db: Database, table: string): Set<string> {
  try {
    const rows = db.prepare(`PRAGMA table_info(${table})`).all() as TableInfoRow[];
    return new Set(rows.map((row) => row.name));
  } catch {
    return new Set();
  }
}

function readSelfKey(db: Database): string {
  try {
    const row = db.prepare(`SELECT value FROM settings_kv WHERE key = 'voice'`).get() as
      | { value: string }
      | undefined;
    const parsed: unknown = JSON.parse(row?.value ?? '{}');
    const id =
      typeof parsed === 'object' && parsed !== null
        ? (parsed as Record<string, unknown>).avatarModelId
        : null;
    return typeof id === 'string' && id.trim() ? id : DEFAULT_AVATAR_MODEL_ID;
  } catch {
    return DEFAULT_AVATAR_MODEL_ID;
  }
}

function relationScore(state: EmotionState): number {
  return (
    RELATIONSHIP_INTIMACY_WEIGHT * state.relation.intimacy +
    RELATIONSHIP_TRUST_WEIGHT * state.relation.trust
  );
}

/** 多助手旧状态合并为一份：高分优先，同分取最近更新 */
function mergeStates(rows: StateRow[]): EmotionState | null {
  const candidates: Array<{ state: EmotionState; score: number }> = [];
  for (const row of rows) {
    try {
      const parsed = emotionStateSchema.safeParse(JSON.parse(row.state_json));
      if (parsed.success) candidates.push({ state: parsed.data, score: relationScore(parsed.data) });
    } catch {
      /* 损坏行跳过 */
    }
  }
  if (candidates.length === 0) return null;

  candidates.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score;
    return b.state.updatedAt - a.state.updatedAt;
  });
  const primary = candidates[0]!.state;
  const highestLevelEver = Math.max(
    ...candidates.map((item) => item.state.relationship.highestLevelEver),
  );
  const levelFloor = Math.max(...candidates.map((item) => item.state.relationship.levelFloor));
  const updatedAt = Math.max(...candidates.map((item) => item.state.updatedAt));

  const recentById = new Map<string, EmotionState['recentEvents'][number]>();
  for (const item of candidates) {
    for (const event of item.state.recentEvents) {
      if (!recentById.has(event.id)) recentById.set(event.id, event);
    }
  }
  const recentEvents = [...recentById.values()]
    .sort((a, b) => b.timestamp - a.timestamp)
    .slice(0, RECENT_EMOTION_EVENTS_LIMIT);

  return {
    ...primary,
    relationship: { ...primary.relationship, highestLevelEver, levelFloor },
    recentEvents,
    updatedAt,
  };
}

function migrateStates(db: Database, selfKey: string): void {
  db.exec(`
    CREATE TABLE IF NOT EXISTS self_emotion_states (
      self_key   TEXT PRIMARY KEY,
      state_json TEXT NOT NULL,
      updated_at TEXT NOT NULL
    )
  `);
  const oldColumns = tableColumns(db, 'assistant_emotion_states');
  if (oldColumns.size === 0) return;

  const rows = db
    .prepare(`SELECT state_json, updated_at FROM assistant_emotion_states`)
    .all() as StateRow[];
  const merged = mergeStates(rows);

  if (merged) {
    db.prepare(
      `INSERT OR IGNORE INTO self_emotion_states(self_key, state_json, updated_at)
       VALUES (?, ?, ?)`,
    ).run(selfKey, JSON.stringify(merged), new Date(merged.updatedAt).toISOString());
  }
  db.exec('DROP TABLE assistant_emotion_states');
}

function migrateEvents(db: Database, selfKey: string): void {
  const columns = tableColumns(db, 'emotion_events');
  if (columns.size === 0 || columns.has('self_key')) return;

  db.exec('DROP TABLE IF EXISTS emotion_events_v64');
  db.exec(`
    CREATE TABLE emotion_events_v64 (
      id           TEXT PRIMARY KEY,
      self_key     TEXT NOT NULL,
      assistant_id TEXT REFERENCES assistants(id) ON DELETE SET NULL,
      type         TEXT NOT NULL,
      source       TEXT NOT NULL,
      emotion      TEXT,
      intensity    REAL,
      message_id   TEXT REFERENCES messages(id) ON DELETE SET NULL,
      created_at   TEXT NOT NULL
    )
  `);
  db.prepare(
    `INSERT INTO emotion_events_v64
       (id, self_key, assistant_id, type, source, emotion, intensity, message_id, created_at)
     SELECT e.id, ?, 
            CASE WHEN EXISTS (SELECT 1 FROM assistants a WHERE a.id = e.assistant_id)
                 THEN e.assistant_id ELSE NULL END,
            e.type, e.source, e.emotion, e.intensity,
            CASE WHEN EXISTS (SELECT 1 FROM messages m WHERE m.id = e.message_id)
                 THEN e.message_id ELSE NULL END,
            e.created_at
       FROM emotion_events e`,
  ).run(selfKey);
  db.exec('DROP TABLE emotion_events');
  db.exec('ALTER TABLE emotion_events_v64 RENAME TO emotion_events');
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_emotion_events_self
      ON emotion_events(self_key, created_at DESC)
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_emotion_events_assistant
      ON emotion_events(assistant_id, created_at DESC)
  `);
}

function migrateMilestones(db: Database, selfKey: string): void {
  const columns = tableColumns(db, 'relationship_milestones');
  if (columns.size === 0 || columns.has('self_key')) return;

  db.exec('DROP TABLE IF EXISTS relationship_milestones_v64');
  db.exec(`
    CREATE TABLE relationship_milestones_v64 (
      id            TEXT PRIMARY KEY,
      self_key      TEXT NOT NULL,
      assistant_id  TEXT REFERENCES assistants(id) ON DELETE SET NULL,
      milestone_key TEXT NOT NULL,
      achieved_at   TEXT NOT NULL,
      payload_json  TEXT NOT NULL DEFAULT '{}'
    )
  `);
  db.prepare(
    `INSERT INTO relationship_milestones_v64
       (id, self_key, assistant_id, milestone_key, achieved_at, payload_json)
     SELECT 'milestone:' || ? || ':' || rm.milestone_key, ?,
            CASE WHEN EXISTS (SELECT 1 FROM assistants a WHERE a.id = rm.assistant_id)
                 THEN rm.assistant_id ELSE NULL END,
            rm.milestone_key, rm.achieved_at, rm.payload_json
       FROM relationship_milestones rm
      WHERE rm.id = (
        SELECT id FROM relationship_milestones x
         WHERE x.milestone_key = rm.milestone_key
         ORDER BY x.achieved_at ASC, x.id ASC
         LIMIT 1
      )`,
  ).run(selfKey, selfKey);
  db.exec('DROP TABLE relationship_milestones');
  db.exec('ALTER TABLE relationship_milestones_v64 RENAME TO relationship_milestones');
  db.exec(`
    CREATE UNIQUE INDEX IF NOT EXISTS idx_milestone_unique
      ON relationship_milestones(self_key, milestone_key)
  `);
  db.exec(`
    CREATE INDEX IF NOT EXISTS idx_milestone_self
      ON relationship_milestones(self_key, achieved_at)
  `);
}

export function migrateV064(db: Database): void {
  const selfKey = readSelfKey(db);
  migrateStates(db, selfKey);
  migrateEvents(db, selfKey);
  migrateMilestones(db, selfKey);
}
