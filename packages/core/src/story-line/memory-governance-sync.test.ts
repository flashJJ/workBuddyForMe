import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createDatabase,
  createMeetingMemorySourceRepo,
  createStoryEventRepo,
  createStoryThreadRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import { createWebCipher } from '../secrets/cipher';
import { createMemoryService } from '../memory/memory-service';
import { resolveEmbeddingTarget } from '../ingestion/embedding-target';
import { createMeetingStoryProjection } from './meeting/projection';
import { createStoryLineQuery } from './story-line-query';

vi.mock('../ingestion/embedding-target', () => ({ resolveEmbeddingTarget: vi.fn() }));
const at = '2026-12-08T00:00:00.000Z';

describe('故事线与记忆治理联动', () => {
  let db: DatabaseInstance;
  let memory: ReturnType<typeof createMemoryService>;
  beforeEach(() => {
    db = createDatabase(':memory:');
    vi.mocked(resolveEmbeddingTarget).mockReturnValue(null);
    memory = createMemoryService({ db, cipher: createWebCipher() });
  });
  afterEach(() => db.close());

  async function meetingMemory(content: string, key: string, recipients = ['a', 'b']) {
    const saved = await memory.rememberOne({ kind: 'event', content, importance: 0.8,
      scope: 'meeting', recipientIds: recipients, source: 'meeting' });
    createMeetingMemorySourceRepo(db).addSource({ id: `source-${key}`, memoryId: saved.id,
      meetingId: 'm1', sourceEventKey: key, sourceEventId: `e-${key}`,
      eventType: 'decision', evidence: [], createdAt: at });
    createMeetingStoryProjection(db).backfill(at);
    return saved;
  }

  function visibleToA() {
    return createStoryLineQuery(db).list({ limit: 50 }, { viewer: 'assistant', assistantId: 'a' }).items;
  }

  it('编辑后只展示当前正文；合并/归档/撤回立即从助手入口消失', async () => {
    const first = await meetingMemory('旧的发布安排', 'decision:1');
    await memory.update(first.id, { content: '纠正后的发布安排' });
    const item = visibleToA().find((event) => event.memoryId === first.id);
    expect(item?.memoryContent).toBe('纠正后的发布安排');

    const duplicate = await meetingMemory('重复的会议事实', 'decision:2');
    await memory.update(first.id, { mergeIds: [duplicate.id] });
    expect(visibleToA().some((event) => event.memoryId === duplicate.id)).toBe(false);
    expect(createStoryLineQuery(db).list({}, { viewer: 'user' }).items
      .find((event) => event.memoryId === duplicate.id)?.memoryStatus).toBe('archived');

    createMeetingMemorySourceRepo(db).removeGrant(first.id, 'a');
    expect(visibleToA().some((event) => event.memoryId === first.id)).toBe(false);
    await memory.update(first.id, { status: 'archived' });
    expect(visibleToA()).toHaveLength(0);
  });

  function seedReview(eventId: string, memoryId: string | null, id = 'r1') {
    db.prepare(`INSERT INTO story_reviews(id,assistant_id,week_key,week_start,week_end,status,
      title,content,created_at,updated_at) VALUES(?,'a','2026-12-07','s','e','confirmed',
      '旧标题','不应残留的回顾正文',?,?)`).run(id, at, at);
    db.prepare(`INSERT INTO story_review_sources(review_id,event_id,memory_id,source_key,created_at)
      VALUES(?,?,?,?,?)`).run(id, eventId, memoryId, `source:${eventId}`, at);
  }

  function invalidRow(id = 'r1') {
    return db.prepare(`SELECT status,title,content,invalid_reason FROM story_reviews WHERE id=?`).get(id);
  }

  it('物理删除/按状态清空同步遗忘事件，重复删除不产生孤立正文或 FTS', async () => {
    const deleted = await meetingMemory('即将删除的秘密', 'decision:delete');
    const eventRepo = createStoryEventRepo(db);
    const event = eventRepo.list({ memoryId: deleted.id }).items[0]!;
    seedReview(event.id, String(deleted.id));
    expect(memory.remove(deleted.id)).toBe(true);
    expect(invalidRow()).toMatchObject({ status: 'invalidated', title: '', content: '',
      invalid_reason: 'source-forgotten' });
    expect(memory.remove(deleted.id)).toBe(false);
    expect(eventRepo.getById(event.id)?.status).toBe('forgotten');
    expect(eventRepo.getById(event.id)?.threadId).toBeNull();
    expect(visibleToA()).toHaveLength(0);
    expect(db.prepare(`SELECT COUNT(*) n FROM memories_fts WHERE memory_id=?`).get(Number(deleted.id)))
      .toMatchObject({ n: 0 });

    const archived = await meetingMemory('稍后清空的归档', 'decision:archive');
    const archivedEvent = eventRepo.list({ memoryId: archived.id }).items[0]!;
    seedReview(archivedEvent.id, String(archived.id), 'r2');
    const threads = createStoryThreadRepo(db);
    threads.insert({ id: 't-clear', title: '待重算线', createdAt: at, updatedAt: at });
    eventRepo.setThread(archivedEvent.id, 't-clear', at);
    expect(threads.get('t-clear')?.lastEventAt).toBe(at);
    await memory.update(archived.id, { status: 'archived' });
    expect(memory.clearByStatus('archived')).toBeGreaterThan(0);
    expect(invalidRow('r2')).toMatchObject({ status: 'invalidated', title: '', content: '' });
    expect(eventRepo.list({ memoryId: archived.id, status: 'forgotten' }).items).toHaveLength(1);
    expect(threads.get('t-clear')?.lastEventAt).toBeNull();
    expect(db.prepare(`SELECT COUNT(*) n FROM meeting_memory_sources WHERE memory_id=?`)
      .get(archived.id)).toMatchObject({ n: 0 });
    expect(visibleToA()).toHaveLength(0);
  });
});
