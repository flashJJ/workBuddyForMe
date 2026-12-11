import Database from 'better-sqlite3';
import { describe, expect, it } from 'vitest';
import { applyMigrations, getSchemaVersion } from './runner';
import { migrateV073 } from './v073-meeting-knowledge';
import { createMeetingKnowledgeGrantRepo } from '../repositories/meeting/knowledge/grant-repo';

describe('v073 会议知识授权迁移', () => {
  it('72→73 为历史会议写入关闭授权和空引用，重复执行幂等', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 72);
    db.prepare(`INSERT INTO meetings(id,topic,member_ids,mode,model_id,status,auto_rounds,created_at)
      VALUES('m1','议题','["a","b"]','manual',NULL,'finished',0,'2026-12-10T00:00:00Z')`).run();
    db.prepare(`INSERT INTO meeting_messages(id,meeting_id,seq,speaker_kind,speaker_name,content,created_at)
      VALUES('msg1','m1',1,'assistant','A','历史发言','2026-12-10T00:00:00Z')`).run();
    expect(applyMigrations(db, 73).applied).toEqual([73]);
    const grant = db.prepare(`SELECT * FROM meeting_capability_grants WHERE meeting_id='m1'`).get() as {
      enabled: number; grant_version: number; knowledge_base_id: string | null;
    };
    expect(grant).toMatchObject({ enabled: 0, grant_version: 0, knowledge_base_id: null });
    const message = db.prepare(`SELECT knowledge_refs_json FROM meeting_messages WHERE id='msg1'`).get() as {
      knowledge_refs_json: string;
    };
    expect(message.knowledge_refs_json).toBe('[]');
    expect(() => migrateV073(db)).not.toThrow();
    expect(getSchemaVersion(db)).toBe(73);
    db.close();
  });

  it('版本冲突不覆盖新授权，相同值重复提交不递增', () => {
    const db = new Database(':memory:');
    applyMigrations(db, 73);
    const repo = createMeetingKnowledgeGrantRepo(db);
    repo.ensure('m1', { enabled: false, knowledgeBaseId: null, grantVersion: 0 });
    const enabled = repo.update('m1', { enabled: true, knowledgeBaseId: 'kb1', expectedVersion: 0 });
    expect(enabled?.changed).toBe(true);
    expect(enabled?.grant.grantVersion).toBe(1);
    const stale = repo.update('m1', { enabled: true, knowledgeBaseId: 'kb2', expectedVersion: 0 });
    expect(stale).toBeNull();
    expect(repo.get('m1').knowledgeBaseId).toBe('kb1');
    const same = repo.update('m1', { enabled: true, knowledgeBaseId: 'kb1', expectedVersion: 1 });
    expect(same?.changed).toBe(false);
    expect(same?.grant.grantVersion).toBe(1);
    db.close();
  });
});
