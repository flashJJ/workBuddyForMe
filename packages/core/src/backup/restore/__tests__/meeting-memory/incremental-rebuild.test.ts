import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createMeetingRepository,
  createMemoryRepository,
  createMeetingMemorySourceRepo,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { exportBackup } from '../../../export/export';
import { restoreBackup } from '../../restore';
import { restoreMeetingMemory } from '../../tracks/meeting-memory/restore';
import { createWebCipher } from '../../../../secrets/cipher';
import { ensureSeedData } from '../../../../services/base/seed';

const BASE = '2020-01-01T00:00:00.000Z';
const EMPTY = {
  meetingMemorySettings: [], meetingMemoryBatches: [], meetingMemoryCandidates: [],
  meetingMemorySources: [], meetingMemoryGrants: [],
};

describe('v11 会议记忆增量：全量重建与本地保留', () => {
  let srcDb: DatabaseInstance;
  let dstDb: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-v11-memory-incremental-'));
    setDataRootForTest(tempRoot);
    srcDb = createDatabase(':memory:');
    dstDb = createDatabase(':memory:');
    ensureSeedData(srcDb);
    ensureSeedData(dstDb);
  });

  afterEach(() => {
    srcDb.close();
    dstDb.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('新全量链也能重建时间一致的既有授权跟踪', async () => {
    const assistantId = 'builtin-general';
    createMeetingRepository(srcDb).create({
      id: 'm1', topic: '新全量', memberIds: [assistantId], mode: 'manual', modelId: null,
      createdAt: BASE,
    });
    const memory = createMemoryRepository(srcDb).add({
      kind: 'fact', content: '全量重建', importance: 0.8, scope: 'meeting',
    });
    const mid = String(memory.id);
    const sources = createMeetingMemorySourceRepo(srcDb);
    sources.addSource({
      id: 's1', memoryId: mid, meetingId: 'm1', sourceEventKey: 'decision:1',
      sourceEventId: 'e1', eventType: 'decision', evidence: [], createdAt: BASE,
    });
    sources.addGrants(mid, [assistantId], BASE);
    const full = await exportBackup(
      { db: srcDb, cipher: createWebCipher() }, { tracks: ['events'] },
    );
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, full.archive);
    // 模拟链状态丢失，但保留与归档一致的授权行。
    dstDb.prepare(`DELETE FROM meta WHERE key='backup.meetingMemoryImportedGrants'`).run();
    const secondFull = await exportBackup(
      { db: srcDb, cipher: createWebCipher() }, { tracks: ['events'] },
    );
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, secondFull.archive);
    sources.removeGrant(mid, assistantId);
    const incremental = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['events'], mode: 'incremental' },
    );
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, incremental.archive);
    expect(createMeetingMemorySourceRepo(dstDb).listGrants(mid)).toHaveLength(0);
  });

  it('保留恢复后本地新增的来源/授权；坏 grant 行不触发撤回', async () => {
    const assistantId = 'builtin-general';
    createMeetingRepository(srcDb).create({
      id: 'm1', topic: '本地新增', memberIds: [assistantId], mode: 'manual', modelId: null,
      createdAt: BASE,
    });
    const full = await exportBackup(
      { db: srcDb, cipher: createWebCipher() }, { tracks: ['events'] },
    );
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, full.archive);

    const localMemory = createMemoryRepository(dstDb).add({
      kind: 'fact', content: '恢复后本地记忆', importance: 0.8, scope: 'meeting',
    });
    const localId = String(localMemory.id);
    const dstSources = createMeetingMemorySourceRepo(dstDb);
    dstSources.addSource({
      id: 'local-source', memoryId: localId, meetingId: 'm1', sourceEventKey: 'local:1',
      sourceEventId: 'local-evt', eventType: 'decision', evidence: [], createdAt: BASE,
    });
    dstSources.addGrants(localId, [assistantId]);

    // 源端增量不包含这条目标库本地来源/授权。
    const incremental = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['events'], mode: 'incremental' },
    );
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, incremental.archive);
    expect(dstSources.listByMemory(localId)).toHaveLength(1);
    expect(dstSources.listGrants(localId).map((grant) => grant.assistantId)).toEqual([assistantId]);

    // 已导入授权遇到损坏行时冻结整个撤回，而不是把坏行解释成空接收者。
    await restoreMeetingMemory(dstDb, {
      ...EMPTY,
      snapshotComplete: true,
      meetingMemorySources: [{
        id: 'local-source', memoryId: localId, meetingId: 'm1', sourceEventKey: 'local:1',
        sourceEventId: 'local-evt', eventType: 'decision', evidence: [],
      }],
      meetingMemoryGrants: [{ memoryId: localId, assistantId: 123 }],
    }, new Set(), { reconcile: true, chainId: 'chain-test' });
    expect(dstSources.listGrants(localId)).toHaveLength(1);
  });
});
