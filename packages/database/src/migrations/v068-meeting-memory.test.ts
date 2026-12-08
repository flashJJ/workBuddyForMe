import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';

function tableNames(db: Database.Database): Set<string> {
  const rows = db
    .prepare(`SELECT name FROM sqlite_master WHERE type = 'table'`)
    .all() as Array<{ name: string }>;
  return new Set(rows.map((row) => row.name));
}

describe('v068 迁移：会议记忆', () => {
  it('全新库到达 68，新增五张表', () => {
    const db = new Database(':memory:');
    applyMigrations(db);
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(68);
    expect(getSchemaVersion(db)).toBe(LATEST_SCHEMA_VERSION);
    const tables = tableNames(db);
    for (const name of [
      'meeting_memory_settings',
      'meeting_memory_batches',
      'meeting_memory_candidates',
      'meeting_memory_candidate_grants',
      'meeting_memory_grants',
      'meeting_memory_sources',
    ]) {
      expect(tables.has(name), name).toBe(true);
    }
    db.close();
  });

  it('67→68：历史会议显式关闭，重复执行不覆盖用户设置', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 67);
    db.prepare(
      `INSERT INTO meetings(id,topic,member_ids,mode,status,auto_rounds,created_at,finished_at)
       VALUES ('old','旧会议','["a","b"]','manual','finished',0,'t','t2')`,
    ).run();
    expect(tableNames(db).has('meeting_memory_settings')).toBe(false);

    expect(applyMigrations(db, 68).applied).toEqual([68]);
    const first = db
      .prepare(`SELECT read_enabled,capture_enabled FROM meeting_memory_settings WHERE meeting_id='old'`)
      .get() as { read_enabled: number; capture_enabled: number };
    expect(first).toEqual({ read_enabled: 0, capture_enabled: 0 });

    db.prepare(
      `UPDATE meeting_memory_settings SET read_enabled=1,capture_enabled=1 WHERE meeting_id='old'`,
    ).run();
    // 模拟迁移重放：CREATE/INSERT OR IGNORE 不得覆盖已有设置。
    db.prepare(
      `INSERT OR IGNORE INTO meeting_memory_settings(meeting_id,read_enabled,capture_enabled,updated_at)
       VALUES ('old',0,0,'replay')`,
    ).run();
    const replay = db
      .prepare(`SELECT read_enabled,capture_enabled FROM meeting_memory_settings WHERE meeting_id='old'`)
      .get() as { read_enabled: number; capture_enabled: number };
    expect(replay).toEqual({ read_enabled: 1, capture_enabled: 1 });
    db.close();
  });
});
