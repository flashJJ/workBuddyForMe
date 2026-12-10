import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';
import { migrateV072 } from './v072-meeting-turn-runtime';

describe('v072 会议 turn 运行态迁移', () => {
  it('71→72 新建请求账本与 turn 表，重复执行不影响历史消息', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 71);
    db.prepare(`INSERT INTO meetings(id,topic,member_ids,mode,model_id,status,auto_rounds,created_at)
      VALUES('m1','议题','["a"]','manual',NULL,'active',0,'2026-12-09T00:00:00Z')`).run();
    db.prepare(`INSERT INTO meeting_messages(id,meeting_id,seq,speaker_kind,speaker_name,content,created_at)
      VALUES('msg1','m1',1,'user','用户','历史内容','2026-12-09T00:00:00Z')`).run();

    expect(applyMigrations(db, 72).applied).toEqual([72]);
    const tables = db.prepare(
      `SELECT name FROM sqlite_master WHERE type='table' AND name IN
       ('meeting_turn_requests','meeting_turns') ORDER BY name`,
    ).all() as Array<{ name: string }>;
    expect(tables.map((row) => row.name)).toEqual(['meeting_turn_requests', 'meeting_turns']);
    expect(db.prepare(`SELECT COUNT(*) AS n FROM meeting_messages WHERE id='msg1'`).get()).toMatchObject({ n: 1 });
    expect(() => migrateV072(db)).not.toThrow();
    expect(getSchemaVersion(db)).toBe(72);
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(72);
    db.close();
  });
});
