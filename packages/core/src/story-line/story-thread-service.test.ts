import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { createStoryThreadService } from './story-thread-service';
import { recordPerformanceStory } from './performance-story-ingest';

const at = '2026-12-08T00:00:00.000Z';

describe('故事线索服务', () => {
  let db: DatabaseInstance;
  let audit: { append: ReturnType<typeof vi.fn> };
  beforeEach(() => {
    db = createDatabase(':memory:');
    audit = { append: vi.fn() };
  });
  afterEach(() => db.close());

  it('创建/关联/移出/关闭/重开可重复，版本冲突和不存在 ID 明确', () => {
    const service = createStoryThreadService(db, audit as never);
    const event = recordPerformanceStory(db, { sceneId: 'gen.a', title: '首演', occurredAt: at }).event;
    const thread = service.create({ title: '发布线', theme: '', tags: [] }, at);
    expect(thread.version).toBe(1);

    const linked = service.setEventThread(event.id, { threadId: thread.id }, at)!;
    expect(linked.threadId).toBe(thread.id);
    const touched = service.list().items[0]!;
    expect(touched.lastEventAt).toBe(at);
    const again = service.setEventThread(event.id, { threadId: thread.id }, at);
    expect(again?.version).toBe(linked.version);

    const closed = service.update(thread.id, { status: 'closed' }, at);
    expect(closed && closed.status).toBe('closed');
    expect(() => service.update(thread.id, { status: 'open', expectedVersion: 1 }, at))
      .toThrowError(ApiError);
    const reopened = service.update(thread.id, { status: 'open' }, at);
    expect(reopened && reopened.status).toBe('open');

    const removed = service.setEventThread(event.id, { threadId: null }, at);
    expect(removed?.threadId).toBeNull();
    expect(() => service.setEventThread(event.id, { threadId: 'missing' }, at)).toThrow(/not found|不存在/i);
    expect(() => service.update('missing', { title: 'x' }, at)).toThrow(ApiError);
    expect(audit.append).toHaveBeenCalledWith(expect.objectContaining({ kind: 'story_thread_created' }));
  });

  it('遗忘事件不能重新归入线索', () => {
    const service = createStoryThreadService(db);
    const event = recordPerformanceStory(db, { sceneId: 'gen.b', title: '遗忘', occurredAt: at }).event;
    const thread = service.create({ title: '线', theme: '', tags: [] }, at);
    db.prepare(`UPDATE story_events SET status='forgotten' WHERE id=?`).run(event.id);
    expect(() => service.setEventThread(event.id, { threadId: thread.id }, at)).toThrow(ApiError);
  });
});
