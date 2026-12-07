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
