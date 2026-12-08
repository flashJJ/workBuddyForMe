import { beforeEach, afterEach, describe, expect, it, vi } from 'vitest';
import {
  createDatabase,
  createMeetingMemorySourceRepo,
  createMemoryRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { createMeetingMemoryReader } from './meeting-memory-recall';
import type { MemoryService } from '../../memory/memory-service';

describe('会议记忆 reader 超时', () => {
  let db: DatabaseInstance;
  beforeEach(() => { db = createDatabase(':memory:'); });
  afterEach(() => { db.close(); vi.useRealTimers(); });

  it('向量召回的会议记忆补齐来源事件类型，普通记忆不会导致整体降级', async () => {
    const memory = {
      recall: vi.fn(async () => [
        { id: '1', scope: 'meeting', kind: 'fact', content: '会议决定', pinned: false },
        { id: '2', scope: 'assistant', kind: 'preference', content: '私有偏好', pinned: false },
      ]),
    } as unknown as MemoryService;
    const sources = createMeetingMemorySourceRepo(db);
    sources.addSource({ id: 's1', memoryId: '1', meetingId: 'old', sourceEventKey: 'decision:1',
      sourceEventId: 'e1', eventType: 'decision', evidence: [], createdAt: '2020-01-01T00:00:00Z' });
    const reader = createMeetingMemoryReader({
      memory, repo: { list: () => [] } as never, sources,
    });
    await expect(reader.read({ meetingId: 'm1', topic: '发布', speakerId: 'a',
      memberIds: ['a', 'b'], userAnchor: '继续', recentTranscript: [] }))
      .resolves.toMatchObject({ degraded: false, block: expect.stringContaining('会议决定') });
  });

  it('800ms 内未返回则降级为空块，不阻断会议', async () => {
    vi.useFakeTimers();
    const memory = {
      recall: vi.fn(() => new Promise(() => undefined)),
    } as unknown as MemoryService;
    const reader = createMeetingMemoryReader({
      memory,
      repo: createMemoryRepository(db),
      sources: createMeetingMemorySourceRepo(db),
    });
    const promise = reader.read({
      meetingId: 'm1', topic: '超时', speakerId: 'a', memberIds: ['a', 'b'],
      userAnchor: '继续', recentTranscript: [],
    });
    await vi.advanceTimersByTimeAsync(850);
    await expect(promise).resolves.toMatchObject({ block: null, degraded: true });
  });
});
