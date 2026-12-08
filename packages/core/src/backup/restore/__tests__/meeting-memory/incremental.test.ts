import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createDatabase,
  createMeetingMemoryCandidateRepo,
  createMeetingMemorySourceRepo,
  createMeetingRepository,
  createMemoryRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { exportBackup } from '../../../export/export';
import { restoreBackup } from '../../restore';
import {
  readMeetingMemoryPayloads,
  restoreMeetingMemory,
} from '../../tracks/meeting-memory/restore';
import { createWebCipher } from '../../../../secrets/cipher';
import { ensureSeedData } from '../../../../services/base/seed';

const BASE = '2020-01-01T00:00:00.000Z';
const LATER = '2020-01-02T00:00:00.000Z';
const NEWER = '2020-01-03T00:00:00.000Z';
const EMPTY = {
  meetingMemorySettings: [], meetingMemoryBatches: [], meetingMemoryCandidates: [],
  meetingMemorySources: [], meetingMemoryGrants: [],
};

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c1', batchId: 'b1', meetingId: 'm1', sourceEventKey: 'decision:1',
    sourceEventId: 'evt1', eventType: 'decision' as const, kind: 'fact' as const,
    content: '周五发布', importance: 0.8, confidence: 0.9, evidence: [],
    createdAt: BASE, updatedAt: BASE, ...overrides,
  };
}

describe('v11 会议记忆增量对账', () => {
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

  it('撤回/丢弃生效，不覆盖更新的本地编辑，也不给既有记忆扩权', async () => {
    const assistants = ['builtin-general', 'assistant-2'];
    createAssistantRepository(srcDb).create({
      id: assistants[1]!, name: '第二助手', emoji: null, color: null, systemPrompt: '',
      temperature: 1, topP: 1, maxTokens: null, modelId: null, knowledgeBaseIds: [],
      enabledTools: [], retrieveAlways: false, isBuiltin: false, sortOrder: 1,
    });
    createMeetingRepository(srcDb).create({
      id: 'm1', topic: '增量对账', memberIds: assistants, mode: 'manual', modelId: null,
      createdAt: BASE,
    });
    const memory = createMemoryRepository(srcDb).add({
      kind: 'fact', content: '周五发布', importance: 0.8, scope: 'meeting',
    });
    srcDb.prepare(`UPDATE memories SET created_at=?, updated_at=? WHERE id=?`)
      .run(BASE, BASE, memory.id);
    const mid = String(memory.id);
    const repo = createMeetingMemoryCandidateRepo(srcDb);
    repo.createBatch({
      id: 'b1', meetingId: 'm1', status: 'ready', trigger: 'auto', resultVersion: 1,
      sourceFingerprint: 'fp', createdAt: BASE, completedAt: BASE,
    });
    repo.insertCandidate({ ...candidate(), selected: true, recipientIds: assistants });
    const sources = createMeetingMemorySourceRepo(srcDb);
    sources.addSource({
      id: 's1', memoryId: mid, meetingId: 'm1', sourceEventKey: 'decision:1',
      sourceEventId: 'evt1', eventType: 'decision', evidence: [], createdAt: BASE,
    });
    sources.addGrants(mid, assistants, BASE);

    const full = await exportBackup(
      { db: srcDb, cipher: createWebCipher() }, { tracks: ['events'] },
    );
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, full.archive);

    sources.removeGrant(mid, assistants[1]!);
    repo.updateCandidate('c1', { content: '源库编辑', editVersion: 1, updatedAt: LATER });
    repo.discardCandidate('c1', 2, LATER);
    srcDb.prepare(`UPDATE meeting_memory_candidates SET status='discarded', edit_version=3,
      updated_at=?, selected=0 WHERE id='c1'`).run(LATER);
    const incremental = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['events'], mode: 'incremental' },
    );
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, incremental.archive);

    const dstSources = createMeetingMemorySourceRepo(dstDb);
    const grantedIds = () => dstSources.listGrants(mid).map((grant) => grant.assistantId);
    expect(grantedIds()).toEqual([assistants[0]]);
    expect(createMeetingMemoryCandidateRepo(dstDb).getCandidate('c1')).toMatchObject({
      status: 'discarded', content: '源库编辑', editVersion: 3,
    });

    // 快照中重新出现的 B 不得给目标库既有记忆扩权。
    await restoreMeetingMemory(dstDb, {
      ...EMPTY,
      meetingMemorySources: [{
        id: 's1', memoryId: mid, meetingId: 'm1', sourceEventKey: 'decision:1',
        sourceEventId: 'evt1', eventType: 'decision', evidence: [], createdAt: BASE,
      }],
      meetingMemoryGrants: assistants.map((assistantId) => ({
        memoryId: mid, assistantId, createdAt: BASE,
      })),
    }, new Set(), { reconcile: true, chainId: 'chain-test' });
    expect(grantedIds()).toEqual([assistants[0]]);

    // 目标库随后产生更高版本；旧快照不能回滚它。
    dstDb.prepare(`UPDATE meeting_memory_candidates SET content='目标库新编辑', edit_version=9,
      updated_at=? WHERE id='c1'`).run(NEWER);
    await restoreMeetingMemory(dstDb, readMeetingMemoryPayloads(new Map([
      ['meetingMemoryCandidates.json', Buffer.from(JSON.stringify([
        candidate({ content: '过期快照', status: 'ready', editVersion: 2, updatedAt: LATER }),
      ]))],
    ])), new Set(), { reconcile: true });
    expect(createMeetingMemoryCandidateRepo(dstDb).getCandidate('c1')?.content)
      .toBe('目标库新编辑');
  });

  it('重复恢复同一全量后，增量撤回仍能收敛链导入授权', async () => {
    const assistantId = 'builtin-general';
    createMeetingRepository(srcDb).create({
      id: 'm1', topic: '重放', memberIds: [assistantId], mode: 'manual', modelId: null,
      createdAt: BASE,
    });
    const memory = createMemoryRepository(srcDb).add({
      kind: 'fact', content: '重放记忆', importance: 0.8, scope: 'meeting',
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
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, full.archive);
    expect(createMeetingMemorySourceRepo(dstDb).listGrants(mid)).toHaveLength(1);

    sources.removeGrant(mid, assistantId);
    const incremental = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['events'], mode: 'incremental' },
    );
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, incremental.archive);
    expect(createMeetingMemorySourceRepo(dstDb).listGrants(mid)).toHaveLength(0);
  });

  it('来源与授权同时从快照消失时，仍撤回链导入授权', async () => {
    const assistantId = 'builtin-general';
    createMeetingRepository(srcDb).create({
      id: 'm1', topic: '删除来源', memberIds: [assistantId], mode: 'manual', modelId: null,
      createdAt: BASE,
    });
    const memory = createMemoryRepository(srcDb).add({
      kind: 'fact', content: '将删除', importance: 0.8, scope: 'meeting',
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
    sources.deleteForMemory(mid);

    const incremental = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['events'], mode: 'incremental' },
    );
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, incremental.archive);
    expect(createMeetingMemorySourceRepo(dstDb).listGrants(mid)).toHaveLength(0);
    expect(createMeetingMemorySourceRepo(dstDb).listByMemory(mid)).toHaveLength(1);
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
