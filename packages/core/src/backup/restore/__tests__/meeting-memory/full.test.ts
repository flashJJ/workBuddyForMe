import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAssistantRepository,
  createDatabase,
  createMeetingMemoryCandidateRepo,
  createMeetingMemorySettingsRepo,
  createMeetingMemorySourceRepo,
  createMeetingRepository,
  createMemoryRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { exportBackup } from '../../../export/export';
import { precheckBackup, restoreBackup } from '../../restore';
import { packGzipArchive } from '../../restore.helpers';
import { determineTracks } from '../../restore-track-select';
import { eventsTotal, filterEventsFiles } from '../../../portability/export/incremental-filter';
import {
  readMeetingMemoryPayloads,
  restoreMeetingMemory,
} from '../../tracks/meeting-memory/restore';
import { createWebCipher } from '../../../../secrets/cipher';
import { ensureSeedData } from '../../../../services/base/seed';

const NOW = '2026-12-08T08:00:00.000Z';
const EMPTY = {
  meetingMemorySettings: [], meetingMemoryBatches: [], meetingMemoryCandidates: [],
  meetingMemorySources: [], meetingMemoryGrants: [],
};

function candidate(overrides: Record<string, unknown> = {}) {
  return {
    id: 'c1', batchId: 'b1', meetingId: 'm1', sourceEventKey: 'decision:1',
    sourceEventId: 'evt1', eventType: 'decision', kind: 'fact', content: '周五发布',
    importance: 0.8, confidence: 0.9, evidence: [], createdAt: NOW, updatedAt: NOW,
    ...overrides,
  };
}

function source(overrides: Record<string, unknown> = {}) {
  return {
    id: 's1', memoryId: '1', meetingId: 'm1', sourceEventKey: 'decision:1',
    sourceEventId: 'evt1', eventType: 'decision', evidence: [], createdAt: NOW,
    ...overrides,
  };
}

describe('v11 会议记忆备份恢复', () => {
  let srcDb: DatabaseInstance;
  let dstDb: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-v11-memory-backup-'));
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

  it('roundtrip 保留完整字段与授权，预检/进度同步，二次恢复不重复也不覆盖', async () => {
    createAssistantRepository(srcDb).create({
      id: 'assistant-2', name: '第二助手', emoji: null, color: null, systemPrompt: '',
      temperature: 1, topP: 1, maxTokens: null, modelId: null, knowledgeBaseIds: [],
      enabledTools: [], retrieveAlways: false, isBuiltin: false, sortOrder: 1,
    });
    const assistants = ['builtin-general', 'assistant-2'];
    const meeting = createMeetingRepository(srcDb).create({
      id: 'm1', topic: '发布评审', memberIds: assistants, mode: 'manual', modelId: null,
      createdAt: NOW,
    });
    const settings = createMeetingMemorySettingsRepo(srcDb);
    settings.update(meeting.id, { readEnabled: true, captureEnabled: false, storyRecallEnabled: true });
    const memory = createMemoryRepository(srcDb).add({
      kind: 'fact', content: '周五发布', importance: 0.8,
      scope: 'meeting',
    });
    const batches = createMeetingMemoryCandidateRepo(srcDb);
    batches.createBatch({
      id: 'b1', meetingId: 'm1', status: 'failed', trigger: 'manual', resultVersion: 1,
      sourceFingerprint: 'fp-1', error: '模型超时', createdAt: NOW, completedAt: NOW,
    });
    const inserted = batches.insertCandidate({
      id: 'c1', batchId: 'b1', meetingId: 'm1', sourceEventKey: 'decision:1',
      sourceEventId: 'evt1', eventType: 'decision', kind: 'fact', content: '周五发布',
      importance: 0.8, confidence: 0.9,
      evidence: [{ type: 'meeting_message', meetingId: 'm1', refId: 'msg1', seq: 2 }],
      selected: true, recipientIds: [assistants[0]!, assistants[1]!, 'ghost-assistant'],
      createdAt: NOW,
    });
    batches.markConfirmed({
      id: inserted.id, editVersion: 1, memoryId: String(memory.id),
      confirmationKey: 'confirm:c1', action: 'merge', updatedAt: NOW,
    });
    const sources = createMeetingMemorySourceRepo(srcDb);
    sources.addSource({
      id: 's1', memoryId: String(memory.id), meetingId: 'm1', sourceEventKey: 'decision:1',
      sourceEventId: 'evt1', eventType: 'decision',
      evidence: [{ type: 'meeting_conclusion', meetingId: 'm1', refId: 'conclusion1' }],
      createdAt: NOW,
    });
    sources.addGrants(String(memory.id), assistants, NOW);

    const { archive, manifest } = await exportBackup(
      { db: srcDb, cipher: createWebCipher() }, { tracks: ['events'] },
    );
    const events = manifest.tracks.events!;
    expect(events).toMatchObject({
      meetingMemorySettingCount: 1, meetingMemoryBatchCount: 1,
      meetingMemoryCandidateCount: 1, meetingMemorySourceCount: 1,
      meetingMemoryGrantCount: 2,
    });
    const pre = await precheckBackup(archive);
    expect(pre.tracks).toMatchObject({
      meetingMemorySettings: 1, meetingMemoryBatches: 1, meetingMemoryCandidates: 1,
      meetingMemorySources: 1, meetingMemoryGrants: 2,
    });
    expect(determineTracks(manifest, new Map([
      ['meetingMemoryCandidates.json', Buffer.from('[]')],
    ]))).toContain('events');

    const progressTotals: number[] = [];
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive, {
      onProgress: (event) => {
        if (event.track === 'events') progressTotals.push(event.total);
      },
    });
    expect(progressTotals.at(-1)).toBe(eventsTotal(events));

    const dstBatches = createMeetingMemoryCandidateRepo(dstDb);
    expect(createMeetingMemorySettingsRepo(dstDb).get('m1')).toMatchObject({
      readEnabled: true, captureEnabled: false, storyRecallEnabled: true,
    });
    expect(dstBatches.getBatch('b1')).toMatchObject({
      error: '模型超时', completedAt: NOW, sourceFingerprint: 'fp-1',
    });
    expect(dstBatches.getCandidate('c1')).toMatchObject({
      evidence: [{ type: 'meeting_message', refId: 'msg1', seq: 2 }],
      status: 'confirmed', editVersion: 2, confirmedMemoryId: String(memory.id),
      confirmationKey: 'confirm:c1', confirmationAction: 'merge',
      recipientIds: [...assistants].sort(),
    });
    const dstSources = createMeetingMemorySourceRepo(dstDb);
    expect(dstSources.listAll()).toHaveLength(1);
    expect(dstSources.listAll()[0]).toMatchObject({
      id: 's1', memoryId: String(memory.id), createdAt: NOW,
      evidence: [{ type: 'meeting_conclusion', refId: 'conclusion1' }],
    });
    expect(dstSources.listAllGrants()).toHaveLength(2);
    dstSources.removeGrant(String(memory.id), assistants[1]!);

    dstDb.prepare(`UPDATE meeting_memory_candidates SET content = '本地已编辑' WHERE id = 'c1'`).run();
    createMeetingMemorySettingsRepo(dstDb).update('m1', {
      readEnabled: false, captureEnabled: true,
    });
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(dstBatches.listAllCandidates()).toHaveLength(1);
    expect(dstBatches.getCandidate('c1')?.content).toBe('本地已编辑');
    expect(createMeetingMemorySettingsRepo(dstDb).get('m1')).toMatchObject({
      readEnabled: false, captureEnabled: true,
    });
    expect(dstSources.listAll()).toHaveLength(1);
    expect(dstSources.listAllGrants().map((grant) => grant.assistantId)).toEqual([assistants[0]]);
    const recipientCount = dstDb
      .prepare(`SELECT COUNT(*) AS n FROM meeting_memory_candidate_grants`)
      .get() as { n: number };
    expect(recipientCount.n).toBe(2);
  });

  it('增量保留五类会议记忆完整快照；缺少 events.json 的精简归档仍可恢复', async () => {
    const oldAt = '2025-12-01T00:00:00.000Z';
    const files: Record<string, string> = {
      'meetingMemorySettings.json': JSON.stringify([{ updatedAt: oldAt }, { updatedAt: NOW }]),
      'meetingMemoryBatches.json': JSON.stringify([{ createdAt: oldAt }, { createdAt: NOW }]),
      'meetingMemoryCandidates.json': JSON.stringify([{ createdAt: oldAt }, { createdAt: NOW }]),
      'meetingMemorySources.json': JSON.stringify([{ createdAt: oldAt }, { createdAt: NOW }]),
      'meetingMemoryGrants.json': JSON.stringify([{ createdAt: oldAt }, { createdAt: NOW }]),
    };
    const manifest = {
      files: 'events.json', scheduleCount: 0, usageCount: 0, assistantCount: 0,
    };
    filterEventsFiles(files, manifest, '2026-01-01T00:00:00.000Z');
    expect(manifest).toMatchObject({
      meetingMemorySettingCount: 2, meetingMemoryBatchCount: 2,
      meetingMemoryCandidateCount: 2, meetingMemorySourceCount: 2,
      meetingMemoryGrantCount: 2,
    });
    expect(eventsTotal(manifest)).toBe(10);

    createMeetingRepository(dstDb).create({
      id: 'm1', topic: '精简归档', memberIds: [], mode: 'manual', modelId: null,
    });
    dstDb.prepare(`DELETE FROM meeting_memory_settings WHERE meeting_id = 'm1'`).run();
    const slimManifest = {
      backupSchemaVersion: 11, appVersion: '6.20.0', createdAt: NOW,
      tracks: {
        conversations: { files: '', entryCount: 0 },
        knowledge: { files: '', knowledgeBaseCount: 0, documentCount: 0 },
        settings: { files: '' },
        attachments: { files: '', entryCount: 0, totalBytes: 0 },
        events: {
          files: 'events.json', scheduleCount: 0, usageCount: 0, assistantCount: 0,
          meetingMemorySettingCount: 1,
        },
      },
    };
    const archive = await packGzipArchive([
      { name: 'manifest.json', data: JSON.stringify(slimManifest) },
      {
        name: 'meetingMemorySettings.json',
        data: JSON.stringify([{ meetingId: 'm1', readEnabled: true, captureEnabled: false }]),
      },
    ]);
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(createMeetingMemorySettingsRepo(dstDb).get('m1')).toMatchObject({
      readEnabled: true, captureEnabled: false, storyRecallEnabled: false,
    });
  });

  it('孤儿会议/记忆/助手的设置、批次、候选、来源和授权安全跳过', () => {
    createMeetingRepository(dstDb).create({
      id: 'm1', topic: '保留会议', memberIds: ['builtin-general'], mode: 'manual', modelId: null,
    });
    const memory = createMemoryRepository(dstDb).add({
      kind: 'fact', content: '已有记忆', importance: 0.5, scope: 'meeting',
    });
    const mid = String(memory.id);
    const counts = restoreMeetingMemory(dstDb, {
      meetingMemorySettings: [{ meetingId: 'ghost', readEnabled: true, captureEnabled: true }],
      meetingMemoryBatches: [{
        id: 'gb', meetingId: 'ghost', status: 'ready', trigger: 'auto', resultVersion: 1,
        sourceFingerprint: 'fp', createdAt: NOW,
      }],
      meetingMemoryCandidates: [candidate({ meetingId: 'ghost' })],
      meetingMemorySources: [
        source({ memoryId: mid, meetingId: 'ghost' }),
        source({ id: 's2', memoryId: '999', meetingId: 'm1' }),
        source({ id: 's3', memoryId: mid, meetingId: 'm1' }),
      ],
      meetingMemoryGrants: [
        { memoryId: mid, assistantId: 'ghost-assistant', createdAt: NOW },
        { memoryId: mid, assistantId: 'builtin-general', createdAt: NOW },
        { memoryId: '999', assistantId: 'builtin-general', createdAt: NOW },
      ],
    }, new Set([mid]));
    expect(counts.settings.skipped).toBe(1);
    expect(counts.batches.skipped).toBe(1);
    expect(counts.candidates.skipped).toBe(1);
    expect(counts.sources.skipped).toBe(2);
    expect(counts.grants).toMatchObject({ imported: 1, skipped: 2 });
    expect(createMeetingMemorySourceRepo(dstDb).listAll()).toHaveLength(1);
    expect(createMeetingMemoryCandidateRepo(dstDb).listAllCandidates()).toHaveLength(0);
  });

  it('旧负载缺整组文件及后加字段时按空数组/安全默认值恢复', () => {
    expect(readMeetingMemoryPayloads(new Map())).toEqual({ ...EMPTY, snapshotComplete: false });
    createMeetingRepository(dstDb).create({
      id: 'm1', topic: '旧档会议', memberIds: [], mode: 'manual', modelId: null,
    });
    const memory = createMemoryRepository(dstDb).add({
      kind: 'fact', content: '旧记忆', importance: 0.5, scope: 'meeting',
    });
    const mid = String(memory.id);
    const counts = restoreMeetingMemory(dstDb, {
      ...EMPTY,
      meetingMemorySettings: [{ meetingId: 'm1', readEnabled: false, captureEnabled: false }],
      meetingMemoryCandidates: [candidate({
        recipientIds: undefined, selected: undefined, status: undefined,
        editVersion: undefined, confirmationAction: undefined,
      })],
      meetingMemorySources: [source({ memoryId: mid, id: undefined, createdAt: undefined })],
      meetingMemoryGrants: [{ memoryId: mid, assistantId: 'builtin-general' }],
    });
    expect(counts.candidates.imported).toBe(1);
    expect(createMeetingMemoryCandidateRepo(dstDb).getCandidate('c1')).toMatchObject({
      status: 'ready', editVersion: 1, confirmationAction: null, recipientIds: [],
    });
    expect(createMeetingMemorySourceRepo(dstDb).listAll()[0]?.id)
      .toBe(`legacy:${mid}:m1:decision:1`);
  });
});
