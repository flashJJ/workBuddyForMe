import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createMeetingMemorySourceRepo,
  createMeetingRepository,
  createStoryEventRepo,
  createStoryReviewRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import { recallMeetingStory, MEETING_RECALL_LIMITS } from './recall';
import { createMemoryService } from '../../memory/memory-service';
import { createWebCipher } from '../../secrets/cipher';


const at = '2026-12-09T12:00:00.000Z';
const weekKey = '2026-12-07';

describe('会议故事回忆', () => {
  let db: DatabaseInstance;
  beforeEach(() => { db = createDatabase(':memory:'); });
  afterEach(() => db.close());

  function performanceEvent(id: string) {
    createStoryEventRepo(db).insert({
      id, sourceType: 'performance', sourceKey: `performance:${id}`, sourceEventId: id,
      eventType: 'scene', title: `事件 ${id}`, occurredAt: at, createdAt: at, updatedAt: at,
    });
  }

  function review(id: string, assistantId = 'a', status = 'confirmed', eventId = 'e1', reviewWeek = weekKey) {
    createStoryReviewRepo(db).insert({
      id, assistantId, weekKey: reviewWeek, weekStart: reviewWeek, weekEnd: '2026-12-14',
      status: status as 'confirmed', title: id, content: `正文 ${id}`,
      createdAt: at, updatedAt: at,
    }, [{ eventId, memoryId: null, sourceKey: `performance:${eventId}`, meetingId: null }]);
  }

  it('只返回当前助手有效回顾，refs 不含正文，非法身份/参数被拒绝', () => {
    performanceEvent('e1');
    review('ra');
    review('rb', 'b');
    review('draft', 'a', 'draft');
    const result = recallMeetingStory(db, { assistantId: 'a', meetingMemberIds: ['a', 'b'] }, {});
    expect(result.output).toContain('正文 ra');
    expect(result.output).not.toContain('正文 rb');
    expect(result.output).not.toContain('正文 draft');
    expect(result.refs).toEqual([
      { kind: 'review', id: 'ra', weekKey },
      { kind: 'event', id: 'e1', occurredAt: at, sourceType: 'performance' },
    ]);
    expect(JSON.stringify(result.refs)).not.toContain('正文');
    expect(() => recallMeetingStory(db, { assistantId: 'a', meetingMemberIds: ['b'] }, {}))
      .toThrow(/授权集合/);
    expect(() => recallMeetingStory(db,
      { assistantId: 'a', meetingMemberIds: ['a'] }, { assistantId: 'b' })).toThrow();
  });

  it('会议成员授权变化会过滤会议事件，撤权后不返回旧正文', async () => {
    const meetings = createMeetingRepository(db);
    meetings.create({ id: 'm1', topic: '会议', memberIds: ['a', 'b'], mode: 'manual', modelId: null });
    const memory = await createMemoryService({ db, cipher: createWebCipher() }).rememberOne({
      kind: 'event', content: 'AB 决定', importance: 0.8,
      scope: 'meeting', recipientIds: ['a', 'b'], source: 'meeting',
    });
    createMeetingMemorySourceRepo(db).addSource({
      id: 's1', memoryId: memory.id, meetingId: 'm1', sourceEventKey: 'decision:1',
      sourceEventId: 'm1:decision:1', eventType: 'decision', evidence: [], createdAt: at,
    });
    createStoryEventRepo(db).insert({
      id: 'meeting:e1', sourceType: 'meeting', sourceKey: `${memory.id}:m1:decision:1`,
      sourceEventId: 'm1:decision:1', meetingId: 'm1', memoryId: memory.id, eventType: 'decision',
      title: '会议决定', occurredAt: at, createdAt: at, updatedAt: at,
    });
    const before = recallMeetingStory(db, { assistantId: 'a', meetingMemberIds: ['a', 'b'] }, {});
    expect(before.output).toContain('AB 决定');
    db.prepare(`DELETE FROM meeting_memory_grants WHERE memory_id=? AND assistant_id='b'`).run(memory.id);
    const after = recallMeetingStory(db, { assistantId: 'a', meetingMemberIds: ['a', 'b'] }, {});
    expect(after.output).not.toContain('AB 决定');
    expect(after.refs.some((ref) => ref.id === 'meeting:e1')).toBe(false);
  });

  it('条数与字节有硬上限，已取消信号不执行查询', () => {
    for (let i = 0; i < 12; i++) {
      const id = `e${i}`;
      performanceEvent(id);
      const reviewWeek = new Date(Date.UTC(2026, 0, 5 + i * 7)).toISOString().slice(0, 10);
      review(`r${i}`, 'a', 'confirmed', id, reviewWeek);
    }
    const result = recallMeetingStory(db, { assistantId: 'a', meetingMemberIds: ['a'] }, { limit: 6 });
    expect(result.refs.filter((ref) => ref.kind === 'review').length).toBeLessThanOrEqual(4);
    expect(result.refs.filter((ref) => ref.kind === 'event').length).toBeLessThanOrEqual(6);
    expect(Buffer.byteLength(result.output, 'utf8')).toBeLessThanOrEqual(MEETING_RECALL_LIMITS.outputBytes);
    expect(result.truncated).toBe(true);
    const onlyOne = recallMeetingStory(db,
      { assistantId: 'a', meetingMemberIds: ['a'] }, { limit: 1 });
    expect(onlyOne.refs.filter((ref) => ref.kind === 'review')).toHaveLength(1);
    expect(onlyOne.refs.filter((ref) => ref.kind === 'event')).toHaveLength(1);
    expect(() => recallMeetingStory(db,
      { assistantId: 'a', meetingMemberIds: ['a'], signal: AbortSignal.abort() }, {})).toThrow(/aborted/);
  });
});
