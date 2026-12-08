import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createStoryEventRepo, createStoryThreadRepo, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '../../../../secrets/cipher';
import { ensureSeedData } from '../../../../services/base/seed';
import { exportBackup } from '../../../export/export';
import { precheckBackup, restoreBackup } from '../../restore';
import { packGzipArchive, packManifestArchive } from '../../restore.helpers';

const at = '2026-12-08T00:00:00.000Z';

describe('v12 故事线完整备份 roundtrip', () => {
  let root: string;
  let src: DatabaseInstance;
  let dstPath: string;
  let dst: DatabaseInstance | null = null;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-v12-story-backup-'));
    setDataRootForTest(root);
    src = createDatabase(':memory:');
    ensureSeedData(src);
    dstPath = join(root, 'restored.sqlite');
  });
  afterEach(() => {
    dst?.close();
    src.close();
    resetDataRootForTest();
    rmSync(root, { recursive: true, force: true });
  });

  it('manifest/预检计数正确，恢复后文件库重开与重复恢复不复制', async () => {
    const threads = createStoryThreadRepo(src);
    threads.insert({ id: 't1', title: '发布线', status: 'open', createdAt: at, updatedAt: at });
    createStoryEventRepo(src).insert({ id: 'e1', sourceType: 'performance',
      sourceKey: 'performance:gen.a', sourceEventId: 'gen.a', sceneId: 'gen.a', threadId: 't1',
      eventType: 'scene', title: '首演', occurredAt: at, createdAt: at, updatedAt: at });
    threads.markMigrated('legacy', at, { events: 1 });

    const { archive, manifest } = await exportBackup({ db: src, cipher: createWebCipher() },
      { tracks: ['events'] });
    expect(manifest.backupSchemaVersion).toBe(12);
    expect(manifest.tracks.events).toMatchObject({
      storyEventCount: 1, storyThreadCount: 1, storyMigrationCount: 1,
    });
    const precheck = await precheckBackup(archive);
    expect(precheck.compatible).toBe(true);
    expect(precheck.tracks).toMatchObject({ storyEvents: 1, storyThreads: 1, storyMigrations: 1 });

    dst = createDatabase(dstPath);
    ensureSeedData(dst);
    await restoreBackup({ db: dst, cipher: createWebCipher() }, archive);
    expect(createStoryEventRepo(dst).getById('e1')).toMatchObject({ threadId: 't1', title: '首演' });
    expect(createStoryThreadRepo(dst).get('t1')?.title).toBe('发布线');
    expect(createStoryThreadRepo(dst).migration('legacy')).not.toBeNull();

    dst.close();
    dst = createDatabase(dstPath);
    expect(createStoryEventRepo(dst).list({ limit: 50 }).items).toHaveLength(1);
    await restoreBackup({ db: dst, cipher: createWebCipher() }, archive);
    expect(createStoryEventRepo(dst).list({ limit: 50 }).items).toHaveLength(1);
    expect(createStoryThreadRepo(dst).list()).toHaveLength(1);
    expect(createStoryThreadRepo(dst).get('t1')?.title).toBe('发布线');
  });

  it('v11 缺故事文件按空恢复且不删除本地新增；schema 13 拒绝', async () => {
    dst = createDatabase(dstPath);
    ensureSeedData(dst);
    createStoryEventRepo(dst).insert({ id: 'local', sourceType: 'performance',
      sourceKey: 'performance:local', sourceEventId: 'local', eventType: 'scene',
      title: '本地新增', occurredAt: at, createdAt: at, updatedAt: at });
    const manifest = {
      backupSchemaVersion: 11, appVersion: '6.20.0', createdAt: at,
      tracks: {
        conversations: { files: '', entryCount: 0 },
        knowledge: { files: '', knowledgeBaseCount: 0, documentCount: 0 },
        settings: { files: '' },
        attachments: { files: '', entryCount: 0, totalBytes: 0 },
        events: { files: 'events.json', scheduleCount: 0, usageCount: 0, assistantCount: 0 },
      },
    };
    const archive = await packGzipArchive([
      { name: 'manifest.json', data: JSON.stringify(manifest) },
      { name: 'events.json', data: JSON.stringify({}) },
    ]);
    const pre = await precheckBackup(archive);
    expect(pre.compatible).toBe(true);
    expect(pre.tracks.storyEvents).toBe(0);
    await restoreBackup({ db: dst, cipher: createWebCipher() }, archive);
    expect(createStoryEventRepo(dst).getById('local')?.title).toBe('本地新增');

    const future = await packManifestArchive({ ...manifest, backupSchemaVersion: 13 });
    await expect(restoreBackup({ db: dst, cipher: createWebCipher() }, future)).rejects.toThrow(/高于当前/);
    expect((await precheckBackup(future)).compatible).toBe(false);
  });
});
