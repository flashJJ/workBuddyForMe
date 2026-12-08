import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';
import {
  createDefaultEmotionState,
  createDefaultRelationshipBlock,
} from '@wbfm/shared/schemas';

const SELF = 'vrm:test:self';
const NOW = Date.UTC(2026, 9, 12, 8, 0, 0);

function createV63Database(): Database.Database {
  const db = new Database(':memory:');
  applyMigrations(db, 63);
  db.prepare(
    `INSERT INTO settings_kv(key, value, updated_at)
     VALUES('voice', ?, 't')`,
  ).run(JSON.stringify({ avatarModelId: SELF }));
  for (const id of ['a1', 'a2']) {
    db.prepare(
      `INSERT INTO assistants(id,name,created_at,updated_at) VALUES(?, ?, 't', 't')`,
    ).run(id, `助手${id}`);
  }
  return db;
}

function stateJson(options: {
  intimacy: number;
  trust: number;
  highest: number;
  floor: number;
  updatedAt: number;
  events?: Array<{ id: string; timestamp: number }>;
}): string {
  const state = createDefaultEmotionState(options.updatedAt);
  state.relation = { intimacy: options.intimacy, trust: options.trust };
  state.relationship = {
    ...createDefaultRelationshipBlock(),
    highestLevelEver: options.highest,
    levelFloor: options.floor,
  };
  state.recentEvents = (options.events ?? []).map((event) => ({
    id: event.id,
    type: 'chat' as const,
    source: 'model' as const,
    timestamp: event.timestamp,
  }));
  return JSON.stringify(state);
}

describe('v064 情绪/关系归属改为 selfKey', () => {
  it('版本推进到 64，旧三表重建且数据按规则合并', () => {
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(64);
    const db = createV63Database();

    db.prepare(
      `INSERT INTO assistant_emotion_states(assistant_id, state_json, updated_at)
       VALUES('a1', ?, ?)`,
    ).run(
      stateJson({
        intimacy: 20,
        trust: 10,
        highest: 1,
        floor: 1,
        updatedAt: NOW,
        events: [{ id: 'r1', timestamp: NOW - 1000 }],
      }),
      new Date(NOW).toISOString(),
    );
    db.prepare(
      `INSERT INTO assistant_emotion_states(assistant_id, state_json, updated_at)
       VALUES('a2', ?, ?)`,
    ).run(
      stateJson({
        intimacy: 60,
        trust: 40,
        highest: 2,
        floor: 0,
        updatedAt: NOW + 1000,
        events: [
          { id: 'r2', timestamp: NOW + 500 },
          { id: 'r1', timestamp: NOW - 1000 },
        ],
      }),
      new Date(NOW + 1000).toISOString(),
    );

    db.prepare(
      `INSERT INTO emotion_events(id,assistant_id,type,source,emotion,intensity,message_id,created_at)
       VALUES('e1','a1','praise','model','joy',0.8,NULL,?)`,
    ).run('2026-10-01T00:00:00.000Z');
    db.prepare(
      `INSERT INTO emotion_events(id,assistant_id,type,source,emotion,intensity,message_id,created_at)
       VALUES('e2','a2','chat','model',NULL,NULL,NULL,?)`,
    ).run('2026-10-02T00:00:00.000Z');

    db.prepare(
      `INSERT INTO relationship_milestones(id,assistant_id,milestone_key,achieved_at,payload_json)
       VALUES('m-a1','a1','day_1','2026-10-05T00:00:00.000Z','{"sceneId":"ev.milestone.day1"}')`,
    ).run();
    db.prepare(
      `INSERT INTO relationship_milestones(id,assistant_id,milestone_key,achieved_at,payload_json)
       VALUES('m-a2','a2','day_1','2026-10-03T00:00:00.000Z','{"sceneId":"ev.milestone.day1"}')`,
    ).run();
    db.prepare(
      `INSERT INTO relationship_milestones(id,assistant_id,milestone_key,achieved_at,payload_json)
       VALUES('m-a1-30','a1','day_30','2026-11-01T00:00:00.000Z','{}')`,
    ).run();

    applyMigrations(db);
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);

    const oldTable = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='table' AND name='assistant_emotion_states'`)
      .all();
    expect(oldTable).toHaveLength(0);

    const state = db
      .prepare(`SELECT self_key, state_json, updated_at FROM self_emotion_states`)
      .get() as { self_key: string; state_json: string; updated_at: string };
    expect(state.self_key).toBe(SELF);
    expect(state.updated_at).toBe(new Date(NOW + 1000).toISOString());
    const merged = JSON.parse(state.state_json) as {
      relation: { intimacy: number; trust: number };
      relationship: { highestLevelEver: number; levelFloor: number };
      recentEvents: Array<{ id: string }>;
    };
    // 取复合分最高的 a2（60/40），而非最早的 a1
    expect(merged.relation).toEqual({ intimacy: 60, trust: 40 });
    expect(merged.relationship.highestLevelEver).toBe(2);
    expect(merged.relationship.levelFloor).toBe(1);
    expect(merged.recentEvents.map((event) => event.id)).toEqual(['r2', 'r1']);

    const events = db
      .prepare(`SELECT id, self_key, assistant_id FROM emotion_events ORDER BY id ASC`)
      .all() as Array<{ id: string; self_key: string; assistant_id: string | null }>;
    expect(events).toEqual([
      { id: 'e1', self_key: SELF, assistant_id: 'a1' },
      { id: 'e2', self_key: SELF, assistant_id: 'a2' },
    ]);

    const milestones = db
      .prepare(
        `SELECT id, self_key, assistant_id, milestone_key, achieved_at
           FROM relationship_milestones ORDER BY milestone_key ASC`,
      )
      .all() as Array<{
      id: string;
      self_key: string;
      assistant_id: string | null;
      milestone_key: string;
      achieved_at: string;
    }>;
    expect(milestones).toEqual([
      {
        id: `milestone:${SELF}:day_1`,
        self_key: SELF,
        assistant_id: 'a2',
        milestone_key: 'day_1',
        achieved_at: '2026-10-03T00:00:00.000Z',
      },
      {
        id: `milestone:${SELF}:day_30`,
        self_key: SELF,
        assistant_id: 'a1',
        milestone_key: 'day_30',
        achieved_at: '2026-11-01T00:00:00.000Z',
      },
    ]);

    const unique = db
      .prepare(`SELECT name FROM sqlite_master WHERE type='index' AND name='idx_milestone_unique'`)
      .all();
    expect(unique).toHaveLength(1);
    db.close();
  });

  it('删助手不再删事件/里程碑，只把来源置空', () => {
    const db = createV63Database();
    db.prepare(
      `INSERT INTO emotion_events(id,assistant_id,type,source,emotion,intensity,message_id,created_at)
       VALUES('e1','a1','praise','model','joy',0.8,NULL,?)`,
    ).run('2026-10-01T00:00:00.000Z');
    db.prepare(
      `INSERT INTO relationship_milestones(id,assistant_id,milestone_key,achieved_at,payload_json)
       VALUES('m-a1','a1','day_1','2026-10-05T00:00:00.000Z','{}')`,
    ).run();

    applyMigrations(db);
    db.prepare(`DELETE FROM assistants WHERE id='a1'`).run();

    const event = db
      .prepare(`SELECT self_key, assistant_id FROM emotion_events WHERE id='e1'`)
      .get() as { self_key: string; assistant_id: string | null };
    expect(event).toEqual({ self_key: SELF, assistant_id: null });

    const milestone = db
      .prepare(`SELECT self_key, assistant_id FROM relationship_milestones WHERE milestone_key='day_1'`)
      .get() as { self_key: string; assistant_id: string | null };
    expect(milestone).toEqual({ self_key: SELF, assistant_id: null });
    db.close();
  });
});
