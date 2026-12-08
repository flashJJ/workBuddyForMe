import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createDatabase,
  createConversationRepository,
  createEmotionStateRepository,
  createMessageRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createDefaultEmotionState } from '@wbfm/shared/schemas';
import { CURRENT_BACKUP_SCHEMA_VERSION } from '@wbfm/shared/backup';
import { exportBackup } from '../../export/export';
import { restoreBackup, precheckBackup } from '../restore';
import { createWebCipher } from '../../../secrets/cipher';
import { ensureSeedData } from '../../../services/base/seed';

const SELF = 'vrm:builtin:xuetuan';
const OTHER = 'vrm:user:custom';

describe('备份恢复 · emotion 轨（v5.13 selfKey 归属）', () => {
  let srcDb: DatabaseInstance;
  let dstDb: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-restore-emotion-'));
    setDataRootForTest(tempRoot);
    srcDb = createDatabase(':memory:');
    dstDb = createDatabase(':memory:');
  });

  afterEach(() => {
    srcDb.close();
    dstDb.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('roundtrip：按 selfKey 导入两份状态、幂等不覆盖、归档版本当前', async () => {
    ensureSeedData(srcDb);
    const NOW = Date.UTC(2026, 9, 12, 8, 0, 0);
    const emotionRepo = createEmotionStateRepository(srcDb);
    const builtinState = createDefaultEmotionState(NOW);
    builtinState.mood.happiness = 63;
    builtinState.relation = { intimacy: 71, trust: 66 };
    builtinState.recentEvents = [
      { id: 'e1', type: 'praise', source: 'model', timestamp: NOW },
    ];
    emotionRepo.upsert(SELF, builtinState);

    const otherState = createDefaultEmotionState(NOW);
    otherState.relation.intimacy = 40;
    emotionRepo.upsert(OTHER, otherState);

    const { archive, manifest } = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['emotion'] },
    );
    expect(manifest.backupSchemaVersion).toBe(CURRENT_BACKUP_SCHEMA_VERSION);
    expect(manifest.tracks.emotion?.entryCount).toBe(2);

    const pre = await precheckBackup(archive);
    expect(pre.tracks.emotion).toBe(2);

    // 首次恢复：两份 selfKey 状态都导入（新档保留 selfKey，不代表当前形象）
    const r1 = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(r1.imported.emotion).toBe(2);
    expect(r1.skipped.emotion).toBe(0);

    const dstRepo = createEmotionStateRepository(dstDb);
    const restored = dstRepo.get(SELF);
    expect(restored).not.toBeNull();
    expect(restored?.state.mood.happiness).toBe(63);
    expect(restored?.state.relation).toEqual({ intimacy: 71, trust: 66 });
    expect(restored?.state.recentEvents).toHaveLength(1);
    expect(dstRepo.get(OTHER)?.state.relation.intimacy).toBe(40);

    // 幂等：第二次恢复全部跳过（不覆盖本机关系）
    const r2 = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(r2.imported.emotion).toBe(0);
    expect(r2.skipped.emotion).toBe(2);
  });

  it('旧档（只有 assistantId）归入当前形象，多助手收敛为一份', async () => {
    ensureSeedData(dstDb);
    const NOW = Date.UTC(2026, 9, 12, 8, 0, 0);
    const { packTarGz } = await import('../../export/export-archive');
    const { backupManifestSchema, CURRENT_BACKUP_SCHEMA_VERSION } = await import(
      '@wbfm/shared/backup'
    );
    const low = createDefaultEmotionState(NOW);
    low.relation = { intimacy: 10, trust: 10 };
    const high = createDefaultEmotionState(NOW + 1000);
    high.relation = { intimacy: 70, trust: 60 };
    const manifest = backupManifestSchema.parse({
      backupSchemaVersion: CURRENT_BACKUP_SCHEMA_VERSION,
      appVersion: '5.12.0',
      createdAt: new Date().toISOString(),
      tracks: {
        conversations: { files: 'conversations.json', entryCount: 0 },
        knowledge: { files: 'knowledge.json', knowledgeBaseCount: 0, documentCount: 0 },
        settings: { files: 'settings.json' },
        attachments: { files: 'attachments/', entryCount: 0, totalBytes: 0 },
        emotion: { files: 'emotion.json', entryCount: 2 },
      },
    });
    const emotionJson = JSON.stringify([
      { assistantId: 'builtin-general', state: low, updatedAt: new Date(NOW).toISOString() },
      { assistantId: 'builtin-other', state: high, updatedAt: new Date(NOW + 1000).toISOString() },
    ]);
    const archive = await packTarGz({ 'emotion.json': emotionJson }, [], manifest);

    const result = await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);
    expect(result.imported.emotion).toBe(1);
    expect(result.skipped.emotion).toBe(0);
    const states = createEmotionStateRepository(dstDb).list();
    expect(states).toHaveLength(1);
    expect(states[0]!.state.relation).toEqual({ intimacy: 70, trust: 60 });
  });

  it('M4：事件流水随状态一起导出/恢复；消息外键缺失时置空而非丢弃', async () => {
    ensureSeedData(srcDb);
    const NOW = Date.UTC(2026, 9, 12, 8, 0, 0);
    const stateRepo = createEmotionStateRepository(srcDb);
    const state = createDefaultEmotionState(NOW);
    state.mood.happiness = 50;
    stateRepo.upsert(SELF, state);

    // 直接写事件表（一条有合法消息外键，一条消息不存在）
    const convRepo = createConversationRepository(srcDb);
    const conv = convRepo.create({ assistantId: 'builtin-general' });
    const msgId = createMessageRepository(srcDb).add({
      conversationId: conv.id,
      role: 'user',
      content: '你真棒',
      status: 'completed',
    }).id;
    srcDb
      .prepare(
        `INSERT INTO emotion_events(id,self_key,assistant_id,type,source,emotion,intensity,message_id,created_at)
         VALUES ('ev1',?,'builtin-general','praise','model','joy',0.7,?,?)`,
      )
      .run(SELF, msgId, new Date(NOW).toISOString());
    srcDb
      .prepare(
        `INSERT INTO emotion_events(id,self_key,assistant_id,type,source,created_at)
         VALUES ('ev2',?,'builtin-general','chat','rule',?)`,
      )
      .run(SELF, new Date(NOW + 1000).toISOString());

    const { archive } = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['emotion'] },
    );
    await restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive);

    const rows = dstDb
      .prepare(`SELECT id, self_key, message_id AS mid FROM emotion_events ORDER BY id`)
      .all() as Array<{ id: string; self_key: string; mid: string | null }>;
    // 消息未随备份（未选 conversations 轨）→ ev1 的 message_id 置空；事件本身保留
    expect(rows.map((r) => r.id)).toEqual(['ev1', 'ev2']);
    expect(rows[0]).toMatchObject({ self_key: SELF, mid: null });
  });

  it('损坏 JSON：恢复抛出 VALIDATION_ERROR', async () => {
    ensureSeedData(srcDb);
    const { packTarGz } = await import('../../export/export-archive');
    const { backupManifestSchema, CURRENT_BACKUP_SCHEMA_VERSION } = await import(
      '@wbfm/shared/backup'
    );
    const manifest = backupManifestSchema.parse({
      backupSchemaVersion: CURRENT_BACKUP_SCHEMA_VERSION,
      appVersion: '5.13.0',
      createdAt: new Date().toISOString(),
      tracks: {
        conversations: { files: 'conversations.json', entryCount: 0 },
        knowledge: { files: 'knowledge.json', knowledgeBaseCount: 0, documentCount: 0 },
        settings: { files: 'settings.json' },
        attachments: { files: 'attachments/', entryCount: 0, totalBytes: 0 },
        emotion: { files: 'emotion.json', entryCount: 1 },
      },
    });
    const archive = await packTarGz({ 'emotion.json': 'not-json' }, [], manifest);

    await expect(
      restoreBackup({ db: dstDb, cipher: createWebCipher() }, archive),
    ).rejects.toThrow(/emotion\.json/);
  });
});
