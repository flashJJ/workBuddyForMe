import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createMeetingMemorySourceRepo,
  createStoryEventRepo,
  createStoryReviewRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import { createAuditService } from '../../governance/audit';
import { createReviewService } from './review-service';

const at = '2026-12-09T12:00:00.000Z';
const weekKey = '2026-12-07';

describe('故事回顾状态服务', () => {
  let db: DatabaseInstance;
  beforeEach(() => { db = createDatabase(':memory:'); });
  afterEach(() => db.close());

  function seed(options: { assistantId?: string; id?: string; status?: string; memory?: boolean } = {}) {
    const assistantId = options.assistantId ?? 'a';
    const eventId = `e-${assistantId}`;
    let memoryId: string | null = null;
    if (options.memory) {
      const result = db.prepare(`INSERT INTO memories(kind,content,importance,status,created_at,updated_at,
        scope,source,version) VALUES('event','会议事实',0.8,'active',?,?,'meeting','meeting',1)`)
        .run(at, at);
      memoryId = String(result.lastInsertRowid);
      db.prepare(`INSERT INTO meeting_memory_grants(memory_id,assistant_id,created_at) VALUES(?,?,?)`)
        .run(memoryId, assistantId, at);
    }
    createStoryEventRepo(db).insert({ id: eventId, sourceType: options.memory ? 'meeting' : 'performance',
      sourceKey: `${eventId}:key`, sourceEventId: eventId, ...(memoryId ? { memoryId } : {}),
      eventType: 'scene', title: '首演', occurredAt: at, createdAt: at, updatedAt: at });
    return createStoryReviewRepo(db).insert({ id: options.id ?? 'r1', assistantId, weekKey,
      weekStart: 's', weekEnd: 'e', status: (options.status ?? 'draft') as 'draft',
      title: '标题', content: '正文', createdAt: at, updatedAt: at },
    [{ eventId, memoryId, sourceKey: `${eventId}:key`, meetingId: null }]);
  }

  it('编辑/确认/重复确认/丢弃与过期版本、跨助手 404', () => {
    const audit = createAuditService(db);
    const service = createReviewService(db, audit, { now: () => new Date(at) });
    const draft = seed();
    expect(() => service.update('r1', 'b', { title: '偷改', expectedVersion: 1 })).toThrow(/不存在/);
    expect(() => service.update('r1', 'a', { title: '新', expectedVersion: 9 }))
      .toThrow(expect.objectContaining({ status: 409 }));
    const edited = service.update('r1', 'a', { title: '新标题', expectedVersion: 1 });
    expect(edited.version).toBe(2);
    const confirmed = service.confirm('r1', 'a', 2);
    expect(confirmed).toMatchObject({ status: 'confirmed', version: 3, confirmedAt: at });
    expect(service.confirm('r1', 'a', 99).id).toBe('r1');
    const revised = service.update('r1', 'a', { content: '确认后修改', expectedVersion: 3 });
    expect(revised).toMatchObject({ status: 'draft', confirmedAt: null, version: 4 });
    expect(service.discard('r1', 'a', 4)).toMatchObject({ status: 'discarded', content: '' });
    expect(service.discard('r1', 'a', 1).status).toBe('discarded');
    const kinds = audit.list({ limit: 20 }).events.map((event) => event.kind);
    expect(kinds).toEqual(expect.arrayContaining([
      'story_review_updated', 'story_review_confirmed', 'story_review_discarded']));
    expect(JSON.stringify(audit.list({ limit: 20 }).events)).not.toContain('确认后修改');
    expect(draft.sources).toHaveLength(1);
  });

  it('授权撤回只失效当前助手回顾；其他助手的完整授权不受影响', () => {
    seed({ id: 'ra', memory: true });
    const shared = db.prepare(`SELECT event_id,memory_id,source_key,meeting_id FROM story_review_sources
      WHERE review_id='ra'`).get() as {
        event_id: string; memory_id: string; source_key: string; meeting_id: string | null;
      };
    db.prepare(`INSERT INTO meeting_memory_grants(memory_id,assistant_id,created_at)
      VALUES(?,'b',?)`).run(shared.memory_id, at);
    createStoryReviewRepo(db).insert({ id: 'rb', assistantId: 'b', weekKey,
      weekStart: 's', weekEnd: 'e', status: 'draft', title: 'B 标题', content: 'B 正文',
      createdAt: at, updatedAt: at }, [{ eventId: shared.event_id, memoryId: shared.memory_id,
      sourceKey: shared.source_key, meetingId: shared.meeting_id }]);
    createMeetingMemorySourceRepo(db).removeGrant(shared.memory_id, 'a');
    const service = createReviewService(db, undefined, { now: () => new Date(at) });
    expect(service.get('ra', 'a')).toMatchObject({ status: 'invalidated', content: '' });
    expect(service.get('rb', 'b')).toMatchObject({ status: 'draft', content: 'B 正文' });
  });

  it('会议来源撤回、归档、TTL 与非法 global 均使确认失败或读取失效', () => {
    for (const [mode, expected] of [
      ['revoke', 'source-access-revoked'], ['archive', 'source-memory-inactive'],
      ['superseded', 'source-memory-superseded'], ['ttl', 'source-expired'],
      ['global', 'source-invalid-global'],
    ] as const) {
      db = createDatabase(':memory:');
      seed({ memory: true });
      const memoryId = String((db.prepare(`SELECT memory_id FROM story_review_sources`)
        .get() as { memory_id: string }).memory_id);
      if (mode === 'revoke') createMeetingMemorySourceRepo(db).removeGrant(memoryId, 'a');
      if (mode === 'archive') db.prepare(`UPDATE memories SET status='archived' WHERE id=?`).run(memoryId);
      if (mode === 'superseded') db.prepare(`UPDATE memories SET superseded_by=999 WHERE id=?`).run(memoryId);
      if (mode === 'ttl') db.prepare(`UPDATE memories SET ttl_at=? WHERE id=?`).run('2020-01-01T00:00:00Z', memoryId);
      if (mode === 'global') db.prepare(`UPDATE memories SET scope='global' WHERE id=?`).run(memoryId);
      const service = createReviewService(db, undefined, { now: () => new Date(at) });
      expect(() => service.confirm('r1', 'a', 1)).toThrow(/来源已失效/);
      const review = db.prepare(`SELECT status,title,content,invalid_reason FROM story_reviews WHERE id='r1'`).get();
      expect(review).toMatchObject({ status: 'invalidated', title: '', content: '', invalid_reason: expected });
      db.close();
    }
  });
});
