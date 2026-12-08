import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import {
  createAssistantRepository,
  createDatabase,
  createMeetingMemoryCandidateRepo,
  createMeetingRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createMeetingMemoryCandidateService } from './meeting-memory-candidate-service';
import { createMemoryService } from '../../memory/memory-service';
import { createWebCipher } from '../../secrets/cipher';
import { ensureSeedData } from '../../services/base/seed';
import { resolveEmbeddingTarget } from '../../ingestion/embedding-target';

vi.mock('../../ingestion/embedding-target', () => ({ resolveEmbeddingTarget: vi.fn() }));

const NOW = '2020-01-01T00:00:00.000Z';

describe('会议候选跨连接并发确认', () => {
  let root: string;
  let dbPath: string;
  let dbs: DatabaseInstance[] = [];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-confirm-concurrency-'));
    setDataRootForTest(root);
    dbPath = join(root, 'meeting.sqlite');
    vi.mocked(resolveEmbeddingTarget).mockReturnValue(null);
  });

  afterEach(() => {
    for (const db of dbs) {
      try { db.close(); } catch { /* already closed */ }
    }
    dbs = [];
    resetDataRootForTest();
    rmSync(root, { recursive: true, force: true });
  });

  function open(): DatabaseInstance {
    const db = createDatabase(dbPath);
    ensureSeedData(db);
    dbs.push(db);
    return db;
  }

  function service(db: DatabaseInstance) {
    const meetings = createMeetingRepository(db);
    return createMeetingMemoryCandidateService({
      db,
      requireMeeting: (id) => {
        const meeting = meetings.findById(id);
        if (!meeting) throw new Error('not found');
        return meeting;
      },
      getMemberName: (id) => id,
      isMemoryEnabled: () => true,
      resolveTarget: () => ({}) as never,
      complete: vi.fn(),
      memory: createMemoryService({ db, cipher: createWebCipher() }),
    });
  }

  it('两个独立连接同时确认同一候选只产生一条正式记忆和一条来源', async () => {
    const setup = open();
    createAssistantRepository(setup).create({
      id: 'assistant-2', name: '第二助手', emoji: null, color: null, systemPrompt: '',
      temperature: 1, topP: 1, maxTokens: null, modelId: null, knowledgeBaseIds: [],
      enabledTools: [], retrieveAlways: false, isBuiltin: false, sortOrder: 1,
    });
    createMeetingRepository(setup).create({
      id: 'm1', topic: '并发确认', memberIds: ['builtin-general', 'assistant-2'],
      mode: 'manual', modelId: null, createdAt: NOW,
    });
    createMeetingRepository(setup).finalize('m1', 'finished');
    const repo = createMeetingMemoryCandidateRepo(setup);
    repo.createBatch({ id: 'b1', meetingId: 'm1', status: 'ready', trigger: 'auto',
      resultVersion: 1, sourceFingerprint: 'fp', createdAt: NOW, completedAt: NOW });
    repo.insertCandidate({
      id: 'c1', batchId: 'b1', meetingId: 'm1', sourceEventKey: 'decision:1',
      sourceEventId: 'e1', eventType: 'decision', kind: 'fact', content: '并发只写一次',
      importance: 0.9, confidence: 0.95, evidence: [{ type: 'meeting_conclusion',
        meetingId: 'm1', refId: 'm1' }], selected: true,
      recipientIds: ['builtin-general', 'assistant-2'], createdAt: NOW,
    });

    const first = service(open());
    const second = service(open());
    const results = await Promise.all([
      first.confirm('m1', { requestId: 'req-a', candidates: [{ candidateId: 'c1', editVersion: 1 }] }),
      second.confirm('m1', { requestId: 'req-b', candidates: [{ candidateId: 'c1', editVersion: 1 }] }),
    ]);
    expect(results.flatMap((result) => result.failures)).toEqual([]);
    expect(results.reduce((sum, result) => sum + result.created, 0)).toBe(1);
    const count = (sql: string) => (setup.prepare(sql).get() as { n: number }).n;
    expect(count(`SELECT COUNT(*) n FROM memories WHERE content='并发只写一次'`)).toBe(1);
    expect(count(`SELECT COUNT(*) n FROM meeting_memory_sources WHERE source_event_key='decision:1'`)).toBe(1);
    expect(count(`SELECT COUNT(*) n FROM story_events WHERE source_type='meeting'`)).toBe(1);
    expect(count(`SELECT COUNT(*) n FROM meeting_memory_grants`)).toBe(2);
  });
});
