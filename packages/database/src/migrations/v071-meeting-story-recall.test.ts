import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyMigrations, getSchemaVersion, LATEST_SCHEMA_VERSION } from './runner';
import { migrateV071 } from './v071-meeting-story-recall';

describe('v071 会议故事回忆迁移', () => {
  it('70→71 增加默认关闭开关与空引用，重复执行保持幂等', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 70);
    db.prepare(`INSERT INTO meetings(id,topic,member_ids,mode,model_id,status,auto_rounds,created_at)
      VALUES('m1','议题','["a","b"]','manual',NULL,'finished',0,'2026-12-09T00:00:00Z')`).run();
    db.prepare(`INSERT INTO meeting_memory_settings(meeting_id,read_enabled,capture_enabled,updated_at)
      VALUES('m1',1,1,'2026-12-09T00:00:00Z')`).run();
    db.prepare(`INSERT INTO meeting_messages(id,meeting_id,seq,speaker_kind,speaker_name,content,created_at)
      VALUES('msg1','m1',1,'assistant','A','历史发言','2026-12-09T00:00:00Z')`).run();

    expect(applyMigrations(db, 71).applied).toEqual([71]);
    const settings = db.prepare(`SELECT story_recall_enabled FROM meeting_memory_settings WHERE meeting_id='m1'`).get() as {
      story_recall_enabled: number;
    };
    const message = db.prepare(`SELECT story_refs_json FROM meeting_messages WHERE id='msg1'`).get() as {
      story_refs_json: string;
    };
    expect(settings.story_recall_enabled).toBe(0);
    expect(message.story_refs_json).toBe('[]');
    expect(() => migrateV071(db)).not.toThrow();
    expect(getSchemaVersion(db)).toBe(71);
    expect(LATEST_SCHEMA_VERSION).toBeGreaterThanOrEqual(71);
    db.close();
  });
});
