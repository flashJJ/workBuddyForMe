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
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { exportBackup } from '../../../export/export';
import { restoreBackup } from '../../restore';
import { createWebCipher } from '../../../../secrets/cipher';
import { ensureSeedData } from '../../../../services/base/seed';
import { createMemoryService } from '../../../../memory/memory-service';

const NOW = '2020-01-01T00:00:00.000Z';

describe('v11 恢复后文件库重开', () => {
  let tempRoot: string;
  let srcDb: DatabaseInstance | null = null;
  let restoredDb: DatabaseInstance | null = null;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-v11-file-restart-'));
    setDataRootForTest(tempRoot);
    srcDb = createDatabase(':memory:');
    ensureSeedData(srcDb);
  });

  afterEach(() => {
    srcDb?.close();
    restoredDb?.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('关闭并重新打开 SQLite 后候选/来源/授权仍在，B 不可召回而 A 可召回', async () => {
    const source = srcDb!;
    const assistants = ['builtin-general', 'assistant-2'];
    createAssistantRepository(source).create({
      id: assistants[1]!, name: '第二助手', emoji: null, color: null, systemPrompt: '',
      temperature: 1, topP: 1, maxTokens: null, modelId: null, knowledgeBaseIds: [],
      enabledTools: [], retrieveAlways: false, isBuiltin: false, sortOrder: 1,
    });
    createMeetingRepository(source).create({
      id: 'm1', topic: '重启恢复', memberIds: assistants, mode: 'manual', modelId: null,
      createdAt: NOW,
    });
    const memory = await createMemoryService({ db: source, cipher: createWebCipher() }).rememberOne({
      kind: 'fact', content: '重启后仍需记得 token-731', importance: 0.9,
      scope: 'meeting', recipientIds: assistants,
    });
    const sources = createMeetingMemorySourceRepo(source);
    sources.addSource({
      id: 's1', memoryId: String(memory.id), meetingId: 'm1', sourceEventKey: 'decision:1',
      sourceEventId: 'e1', eventType: 'decision', evidence: [], createdAt: NOW,
    });
    const candidates = createMeetingMemoryCandidateRepo(source);
    candidates.createBatch({
      id: 'b1', meetingId: 'm1', status: 'ready', trigger: 'auto', resultVersion: 1,
      sourceFingerprint: 'fp', createdAt: NOW, completedAt: NOW,
    });
    candidates.insertCandidate({
      id: 'c1', batchId: 'b1', meetingId: 'm1', sourceEventKey: 'decision:1',
      sourceEventId: 'e1', eventType: 'decision', kind: 'fact', content: '重启后仍需记得 token-731',
      importance: 0.9, confidence: 0.95, evidence: [], selected: true,
      recipientIds: assistants, createdAt: NOW,
    });
    const { archive } = await exportBackup(
      { db: source, cipher: createWebCipher() }, { tracks: ['events'] },
    );
    source.close();
    srcDb = null;

    const dbPath = join(tempRoot, 'restored.sqlite');
    restoredDb = createDatabase(dbPath);
    ensureSeedData(restoredDb);
    await restoreBackup({ db: restoredDb, cipher: createWebCipher() }, archive);
    restoredDb.close();
    restoredDb = createDatabase(dbPath);

    const repo = createMeetingMemoryCandidateRepo(restoredDb);
    expect(repo.getCandidate('c1')).toMatchObject({ id: 'c1', status: 'ready' });
    const restoredSources = createMeetingMemorySourceRepo(restoredDb);
    expect(restoredSources.listByMemory(String(memory.id))).toHaveLength(1);
    expect(restoredSources.listGrants(String(memory.id)).map((grant) => grant.assistantId).sort())
      .toEqual([...assistants].sort());
    restoredSources.removeGrant(String(memory.id), assistants[1]!);
    restoredDb.close();
    restoredDb = createDatabase(dbPath);

    const memoryService = createMemoryService({ db: restoredDb, cipher: createWebCipher() });
    const recallA = await memoryService.recall({ query: 'token-731', assistantId: assistants[0]! });
    const recallB = await memoryService.recall({ query: 'token-731', assistantId: assistants[1]! });
    expect(recallA.map((item) => item.content)).toContain('重启后仍需记得 token-731');
    expect(recallB.map((item) => item.content)).not.toContain('重启后仍需记得 token-731');
  });
});
