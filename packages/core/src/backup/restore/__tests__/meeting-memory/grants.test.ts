import { describe, expect, it } from 'vitest';
import {
  createDatabase,
  createMeetingMemorySourceRepo,
  createMeetingRepository,
  createMemoryRepository,
} from '@wbfm/database';
import { readMeetingMemoryPayloads, restoreMeetingMemory } from '../../tracks/meeting-memory/restore';
import { ensureSeedData } from '../../../../services/base/seed';

const NOW = '2020-01-01T00:00:00.000Z';
const EMPTY = {
  meetingMemorySettings: [], meetingMemoryBatches: [], meetingMemoryCandidates: [],
  meetingMemorySources: [], meetingMemoryGrants: [],
};

describe('会议记忆增量授权对账安全边界', () => {
  it('顶层 grants 非数组按损坏归档拒绝，不解析成空集合', () => {
    const files = new Map([
      ['meetingMemoryGrants.json', Buffer.from('{}')],
    ]);
    expect(() => readMeetingMemoryPayloads(files)).toThrow(/解析失败/);
  });

  it('坏行不撤回已导入授权，重新授权的新时间戳也不被旧快照删除', () => {
    const db = createDatabase(':memory:');
    ensureSeedData(db);
    try {
      createMeetingRepository(db).create({
        id: 'm1', topic: '授权', memberIds: ['builtin-general'], mode: 'manual', modelId: null,
        createdAt: NOW,
      });
      const memory = createMemoryRepository(db).add({
        kind: 'fact', content: '会议记忆', importance: 0.8, scope: 'meeting',
      });
      const memoryId = String(memory.id);
      const sources = createMeetingMemorySourceRepo(db);
      const source = {
        id: 's1', memoryId, meetingId: 'm1', sourceEventKey: 'decision:1',
        sourceEventId: 'e1', eventType: 'decision' as const, evidence: [], createdAt: NOW,
      };
      const grant = { memoryId, assistantId: 'builtin-general', createdAt: NOW };
      const first = restoreMeetingMemory(db, {
        ...EMPTY, meetingMemorySources: [source], meetingMemoryGrants: [grant],
      }, new Set([memoryId]), { chainId: 'chain-a', full: true });
      expect(first.grants.imported).toBe(1);

      restoreMeetingMemory(db, {
        ...EMPTY, snapshotComplete: true, meetingMemorySources: [source],
        meetingMemoryGrants: [{ memoryId, assistantId: 123 }],
      }, new Set(), { reconcile: true, chainId: 'chain-a' });
      expect(sources.listGrants(memoryId)).toHaveLength(1);

      // 模拟用户撤回后重新授权：created_at 已变化，旧链记录不能删除新行。
      sources.removeGrant(memoryId, 'builtin-general');
      sources.addGrants(memoryId, ['builtin-general'], '2020-01-03T00:00:00.000Z');
      restoreMeetingMemory(db, {
        ...EMPTY, snapshotComplete: true, meetingMemorySources: [source],
        meetingMemoryGrants: [],
      }, new Set(), { reconcile: true, chainId: 'chain-a' });
      expect(sources.listGrants(memoryId)[0]?.createdAt).toBe('2020-01-03T00:00:00.000Z');
      // 恢复原始时间戳后，新全量链仍可按快照撤回旧导入授权。
      sources.replaceGrants(memoryId, ['builtin-general'], NOW);
      restoreMeetingMemory(db, {
        ...EMPTY, snapshotComplete: true, meetingMemorySources: [source],
      }, new Set(), { chainId: 'chain-b', full: true, trackExistingGrants: true });
      expect(sources.listGrants(memoryId)).toHaveLength(0);
    } finally {
      db.close();
    }
  });
});
