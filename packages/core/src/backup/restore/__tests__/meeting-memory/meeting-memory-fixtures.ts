/** 会议记忆备份恢复测试夹具（从 meeting-memory/full.test.ts 外提，守 260 行预警） */
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { ensureSeedData } from '../../../../services/base/seed';

export const NOW = '2026-12-08T08:00:00.000Z';
export const EMPTY = {
  meetingMemorySettings: [], meetingMemoryBatches: [], meetingMemoryCandidates: [],
  meetingMemorySources: [], meetingMemoryGrants: [],
};

export function candidate(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c1', batchId: 'b1', meetingId: 'm1', sourceEventKey: 'decision:1',
    sourceEventId: 'evt1', eventType: 'decision', kind: 'fact', content: '周五发布',
    importance: 0.8, confidence: 0.9, evidence: [], createdAt: NOW, updatedAt: NOW,
    ...overrides,
  };
}

export function source(overrides: Record<string, unknown> = {}) {
  return {
    id: 's1', memoryId: '1', meetingId: 'm1', sourceEventKey: 'decision:1',
    sourceEventId: 'evt1', eventType: 'decision', evidence: [], createdAt: NOW,
    ...overrides,
  };
}

export interface MeetingMemoryRestoreHarness {
  srcDb: DatabaseInstance;
  dstDb: DatabaseInstance;
  dispose: () => void;
}

export function createMeetingMemoryRestoreHarness(): MeetingMemoryRestoreHarness {
  const tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-v11-memory-backup-'));
  setDataRootForTest(tempRoot);
  const srcDb = createDatabase(':memory:');
  const dstDb = createDatabase(':memory:');
  ensureSeedData(srcDb);
  ensureSeedData(dstDb);
  return {
    srcDb, dstDb,
    dispose: () => {
      srcDb.close();
      dstDb.close();
      resetDataRootForTest();
      rmSync(tempRoot, { recursive: true, force: true });
    },
  };
}
