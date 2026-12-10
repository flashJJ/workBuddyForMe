import { createDatabase, createMeetingKnowledgeGrantRepo, createMeetingRepository } from '@wbfm/database';
import { describe, expect, it } from 'vitest';
import { restoreMeetingKnowledgeGrants } from '../tracks/meeting-memory/restore-knowledge';
import { stripRuntimeSourceAvailability } from '../../export/export-events-track';

describe('meeting knowledge backup restore', () => {
  it('只恢复存在的会议授权，非法/悬空记录跳过', () => {
    const db = createDatabase();
    const meetings = createMeetingRepository(db);
    meetings.create({ id: 'm1', topic: 't', memberIds: ['a', 'b'], mode: 'manual', modelId: null });
    const result = restoreMeetingKnowledgeGrants(db, [
      { meetingId: 'm1', enabled: true, knowledgeBaseId: 'kb1', grantVersion: 2 },
      { meetingId: 'ghost', enabled: true, knowledgeBaseId: 'kb1', grantVersion: 1 },
      { meetingId: 'm1', enabled: true, knowledgeBaseId: null, grantVersion: 3,
        extra: 'not-allowed' },
    ]);
    expect(result).toEqual({ imported: 1, skipped: 2 });
    expect(createMeetingKnowledgeGrantRepo(db).get('m1')).toMatchObject({
      enabled: true, knowledgeBaseId: 'kb1', grantVersion: 2,
    });
    db.close();
  });

  it('备份导出剥离运行时 available，不修改原消息对象或持久化引用', () => {
    const messages = [{ id: 'm1', knowledgeRefs: [{ kind: 'knowledge', documentId: 'd1',
      documentName: '资料', grantVersion: 1, available: false }] }];
    const exported = stripRuntimeSourceAvailability(messages);
    expect(JSON.stringify(exported)).not.toContain('available');
    expect(messages[0]!.knowledgeRefs[0]!.available).toBe(false);
  });
});
