import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createDatabase, createMeetingMemorySourceRepo, type DatabaseInstance } from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';
import { createWebCipher } from '../secrets/cipher';
import { createMemoryService } from '../memory/memory-service';
import { resolveEmbeddingTarget } from '../ingestion/embedding-target';
import { createMeetingStoryProjection } from './meeting-story-projection';
import { createStoryGovernanceService } from './story-governance-service';
import { recordPerformanceStory } from './performance-story-ingest';

vi.mock('../ingestion/embedding-target', () => ({ resolveEmbeddingTarget: vi.fn() }));
const at = '2026-12-08T00:00:00.000Z';

describe('故事遗忘治理', () => {
  let db: DatabaseInstance;
  let memory: ReturnType<typeof createMemoryService>;
  beforeEach(() => {
    db = createDatabase(':memory:');
    vi.mocked(resolveEmbeddingTarget).mockReturnValue(null);
    memory = createMemoryService({ db, cipher: createWebCipher() });
  });
  afterEach(() => db.close());

  it('演出只遗忘故事事件，重复调用幂等且不删除原场景记录', async () => {
    const event = recordPerformanceStory(db, { sceneId: 'gen.keep', title: '保留场景', occurredAt: at }).event;
    const service = createStoryGovernanceService(db, memory);
    const first = await service.forget(event.id, {}, at);
    const second = await service.forget(event.id, {}, at);
    expect(first.event?.status).toBe('forgotten');
    expect(first.idempotent).toBe(false);
    expect(second.idempotent).toBe(true);
    expect(db.prepare(`SELECT COUNT(*) n FROM story_events`).get()).toMatchObject({ n: 1 });
  });

  it('会议事件未指定记忆动作返回 409；归档/删除走原记忆治理', async () => {
    const saved = await memory.rememberOne({ kind: 'event', content: '会议决定', importance: 0.8,
      scope: 'meeting', recipientIds: ['a', 'b'], source: 'meeting' });
    createMeetingMemorySourceRepo(db).addSource({ id: 's1', memoryId: saved.id, meetingId: 'm1',
      sourceEventKey: 'decision:1', sourceEventId: 'e1', eventType: 'decision', evidence: [], createdAt: at });
    createMeetingStoryProjection(db).backfill(at);
    const event = db.prepare(`SELECT id FROM story_events WHERE memory_id=?`).get(saved.id) as { id: string };
    const service = createStoryGovernanceService(db, memory);
    await expect(service.forget(event.id, {}, at)).rejects.toMatchObject({ status: 409 });

    const archived = await service.forget(event.id, { memoryAction: 'archive' }, at);
    expect(archived.memory).toMatchObject({ id: saved.id, status: 'archived' });
    expect(memory.get(saved.id)?.status).toBe('archived');

    const saved2 = await memory.rememberOne({ kind: 'event', content: '另一条会议决定', importance: 0.8,
      scope: 'meeting', recipientIds: ['a', 'b'], source: 'meeting' });
    createMeetingMemorySourceRepo(db).addSource({ id: 's2', memoryId: saved2.id, meetingId: 'm1',
      sourceEventKey: 'decision:2', sourceEventId: 'e2', eventType: 'decision', evidence: [], createdAt: at });
    createMeetingStoryProjection(db).backfill(at);
    const event2 = db.prepare(`SELECT id FROM story_events WHERE memory_id=?`).get(saved2.id) as { id: string };
    const deleted = await service.forget(event2.id, { memoryAction: 'delete' }, at);
    expect(deleted.memory?.status).toBe('deleted');
    expect(memory.get(saved2.id)).toBeNull();
    expect(() => memory.remove(saved2.id)).not.toThrow();
  });

  it('不存在事件返回 404', async () => {
    const service = createStoryGovernanceService(db, memory);
    await expect(service.forget('missing', {}, at)).rejects.toBeInstanceOf(ApiError);
  });
});
