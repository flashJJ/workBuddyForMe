import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '../../client';
import { createStoryEventRepo } from './story-event-repo';
import { createStoryThreadRepo } from './story-thread-repo';

const NOW = '2020-01-01T00:00:00.000Z';

function event(sourceKey: string, meetingId: string, occurredAt = NOW) {
  return {
    id: `event-${sourceKey}`, sourceType: 'meeting' as const, sourceKey,
    sourceEventId: sourceKey, meetingId, memoryId: `memory-${sourceKey}`,
    eventType: 'decision' as const, title: '发布决定', occurredAt,
    createdAt: NOW, updatedAt: NOW,
  };
}

describe('story-line repositories', () => {
  let db: DatabaseInstance;
  beforeEach(() => { db = createDatabase(':memory:'); });
  afterEach(() => db.close());

  it('跨会议同 key 不碰撞，重复插入返回同一事件', () => {
    const repo = createStoryEventRepo(db);
    const a = repo.insert(event('m1:decision:1', 'm1'));
    const b = repo.insert(event('m2:decision:1', 'm2'));
    const replay = repo.insert(event('m1:decision:1', 'm1'));
    expect(a.inserted).toBe(true);
    expect(b.inserted).toBe(true);
    expect(replay.inserted).toBe(false);
    expect(replay.event.id).toBe(a.event.id);
    expect(repo.list().items).toHaveLength(2);
  });

  it('游标分页遵守 50 上限且不重复', () => {
    const repo = createStoryEventRepo(db);
    for (let i = 0; i < 55; i += 1) {
      repo.insert(event(`e${i}`, 'm1', `2020-01-01T00:00:${String(i).padStart(2, '0')}.000Z`));
    }
    const first = repo.list({ limit: 50 });
    expect(first.items).toHaveLength(50);
    expect(first.nextCursor).toBeTruthy();
    const [occurredAt, id] = first.nextCursor!.split('|');
    const second = repo.list({ limit: 50, beforeOccurredAt: occurredAt, beforeId: id });
    expect(second.items).toHaveLength(5);
    expect(new Set([...first.items, ...second.items].map((item) => item.id)).size).toBe(55);
  });

  it('线索关联/关闭与事件遗忘可重复执行，遗忘后不被 insert 复活', () => {
    const events = createStoryEventRepo(db);
    const threads = createStoryThreadRepo(db);
    const inserted = events.insert(event('e1', 'm1')).event;
    threads.insert({ id: 't1', title: '发布', createdAt: NOW, updatedAt: NOW });
    events.setThread(inserted.id, 't1', NOW);
    threads.touchFromEvent('t1', NOW, NOW);
    expect(threads.get('t1')?.lastEventAt).toBe(NOW);
    const closed = threads.update('t1', { status: 'closed', updatedAt: NOW });
    expect(closed).not.toBe(false);
    expect(closed && 'status' in closed ? closed.status : null).toBe('closed');
    expect(events.forget(inserted.id, NOW)).toBe(true);
    expect(events.forget(inserted.id, NOW)).toBe(false);
    expect(events.getById(inserted.id)?.status).toBe('forgotten');
    expect(events.getById(inserted.id)?.threadId).toBeNull();
    expect(events.insert(event('e1', 'm1')).inserted).toBe(false);
    expect(events.getById(inserted.id)?.status).toBe('forgotten');
  });
});
