import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, createStoryEventRepo, createStoryReviewRepo, createStoryThreadRepo, type DatabaseInstance } from '@wbfm/database';
import { CURRENT_BACKUP_SCHEMA_VERSION } from '@wbfm/shared/backup';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '../../../../secrets/cipher';
import { ensureSeedData } from '../../../../services/base/seed';
import { exportBackup } from '../../../export/export';
import { precheckBackup, restoreBackup } from '../../restore';
import { packGzipArchive, packManifestArchive } from '../../restore.helpers';
import { extractArchiveFull } from '../../restore-archive';
import { packTarGz } from '../../../export/export-archive';

const at = '2026-12-08T00:00:00.000Z';

describe('v13 故事线完整备份 roundtrip', () => {
  let root: string;
  let src: DatabaseInstance;
  let dstPath: string;
  let dst: DatabaseInstance | null = null;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-v13-story-backup-'));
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
    const reviews = createStoryReviewRepo(src);
    const source = { eventId: 'e1', memoryId: null, sourceKey: 'performance:gen.a', meetingId: null };
    reviews.insert({ id: 'r1', assistantId: 'builtin-general',
      weekKey: '2026-12-07', weekStart: at, weekEnd: at, status: 'confirmed',
      title: '首演回顾', content: '完整正文',
      generation: { model: 'm1', omittedEvents: 2 },
      createdAt: at, updatedAt: at }, [source]);
    reviews.insert({ id: 'r2', assistantId: 'builtin-general', weekKey: '2026-11-30',
      weekStart: at, weekEnd: at, status: 'draft', title: '草案', content: '草案正文',
      createdAt: at, updatedAt: at }, [source]);
    reviews.insert({ id: 'r3', assistantId: 'builtin-general', weekKey: '2026-11-23',
      weekStart: at, weekEnd: at, status: 'discarded', title: '', content: '',
      createdAt: at, updatedAt: at }, [source]);
    reviews.insert({ id: 'r4', assistantId: 'builtin-general', weekKey: '2026-11-16',
      weekStart: at, weekEnd: at, status: 'invalidated', title: '', content: '',
      createdAt: at, updatedAt: at }, [source]);
    src.prepare(`UPDATE story_reviews SET version=3,confirmed_at=? WHERE id='r1'`).run(at);
    src.prepare(`UPDATE story_reviews SET discarded_at=? WHERE id='r3'`).run(at);
    src.prepare(`UPDATE story_reviews SET invalid_reason='source-missing' WHERE id='r4'`).run();

    const { archive, manifest } = await exportBackup({ db: src, cipher: createWebCipher() },
      { tracks: ['events'] });
    expect(manifest.backupSchemaVersion).toBe(CURRENT_BACKUP_SCHEMA_VERSION);
    expect(manifest.tracks.events).toMatchObject({
      storyEventCount: 1, storyThreadCount: 1, storyMigrationCount: 1,
      storyReviewCount: 4, storyReviewSourceCount: 4,
    });
    const precheck = await precheckBackup(archive);
    expect(precheck.compatible).toBe(true);
    expect(precheck.tracks).toMatchObject({ storyEvents: 1, storyThreads: 1, storyMigrations: 1,
      storyReviews: 4, storyReviewSources: 4 });

    dst = createDatabase(dstPath);
    ensureSeedData(dst);
    await restoreBackup({ db: dst, cipher: createWebCipher() }, archive);
    expect(createStoryEventRepo(dst).getById('e1')).toMatchObject({ threadId: 't1', title: '首演' });
    expect(createStoryThreadRepo(dst).get('t1')?.title).toBe('发布线');
    expect(createStoryThreadRepo(dst).migration('legacy')).not.toBeNull();
    expect(createStoryReviewRepo(dst).get('r1')).toMatchObject({
      id: 'r1', assistantId: 'builtin-general', weekKey: '2026-12-07',
      weekStart: at, weekEnd: at, status: 'confirmed', title: '首演回顾', content: '完整正文',
      version: 3, generation: { model: 'm1', omittedEvents: 2 },
      createdAt: at, updatedAt: at, confirmedAt: at, sources: [{ eventId: 'e1', memoryId: null,
        sourceKey: 'performance:gen.a', meetingId: null }],
    });
    expect(dst.prepare(`SELECT created_at FROM story_review_sources WHERE review_id='r1'`)
      .get()).toMatchObject({ created_at: at });
    expect(createStoryReviewRepo(dst).get('r3')?.discardedAt).toBe(at);
    expect(createStoryReviewRepo(dst).get('r4')?.invalidReason).toBe('source-missing');

    expect(createStoryReviewRepo(dst).list({ assistantId: 'builtin-general' }).items
      .map((review) => [review.id, review.status, review.version])).toEqual(expect.arrayContaining([
        ['r1', 'confirmed', 3], ['r2', 'draft', 1],
        ['r3', 'discarded', 1], ['r4', 'invalidated', 1],
      ]));

    dst.close();
    dst = createDatabase(dstPath);
    expect(createStoryEventRepo(dst).list({ limit: 50 }).items).toHaveLength(1);
    dst.prepare(`UPDATE story_reviews SET title='本地改名',content='本地正文',version=9 WHERE id='r1'`).run();
    createStoryEventRepo(dst).insert({ id: 'local', sourceType: 'performance',
      sourceKey: 'performance:local', sourceEventId: 'local', eventType: 'scene',
      title: '本地新增', occurredAt: at, createdAt: at, updatedAt: at });
    dst.prepare(`INSERT INTO story_review_sources(review_id,event_id,source_key,created_at)
      VALUES('r1','local','performance:local',?)`).run(at);
    await restoreBackup({ db: dst, cipher: createWebCipher() }, archive);
    expect(createStoryEventRepo(dst).list({ limit: 50 }).items).toHaveLength(2);
    expect(createStoryThreadRepo(dst).list()).toHaveLength(1);
    expect(createStoryThreadRepo(dst).get('t1')?.title).toBe('发布线');
    expect(createStoryReviewRepo(dst).list({ assistantId: 'builtin-general' }).items).toHaveLength(4);
    expect(createStoryReviewRepo(dst).get('r1')).toMatchObject({
      title: '本地改名', content: '本地正文', version: 9,
    });
    expect(createStoryReviewRepo(dst).get('r1')?.sources).toHaveLength(2);
  });

  it('完整归档裁剪任一回顾来源后，预检计数不变但恢复清除 confirmed 正文', async () => {
    createStoryEventRepo(src).insert({ id: 'e1', sourceType: 'performance',
      sourceKey: 'performance:e1', sourceEventId: 'e1', eventType: 'scene',
      title: '首演', occurredAt: at, createdAt: at, updatedAt: at });
    createStoryEventRepo(src).insert({ id: 'e2', sourceType: 'performance',
      sourceKey: 'performance:e2', sourceEventId: 'e2', eventType: 'scene',
      title: '重演', occurredAt: at, createdAt: at, updatedAt: at });
    createStoryReviewRepo(src).insert({ id: 'r-trimmed', assistantId: 'builtin-general',
      weekKey: '2026-12-07', weekStart: at, weekEnd: at, status: 'confirmed',
      title: '双来源回顾', content: '任一来源缺失都不应保留', createdAt: at, updatedAt: at }, [
      { eventId: 'e1', memoryId: null, sourceKey: 'performance:e1', meetingId: null },
      { eventId: 'e2', memoryId: null, sourceKey: 'performance:e2', meetingId: null },
    ]);
    const exported = await exportBackup({ db: src, cipher: createWebCipher() }, { tracks: ['events'] });
    const extracted = await extractArchiveFull(exported.archive);
    const sourceName = 'storyReviewSources.json';
    const sources = JSON.parse(extracted.files.get(sourceName)!.toString('utf8')) as Array<{
      reviewId: string; eventId: string;
    }>;
    expect(sources).toHaveLength(2);
    extracted.files.set(sourceName, Buffer.from(JSON.stringify(sources.slice(0, 1))));
    const files: Record<string, string> = {};
    for (const [name, content] of extracted.files) files[name] = content.toString('utf8');
    const tampered = await packTarGz(files, extracted.binaries, extracted.manifest);
    const precheck = await precheckBackup(tampered);
    expect(precheck.compatible).toBe(true);
    expect(precheck.tracks.storyReviewSources).toBe(2);

    dst = createDatabase(dstPath);
    ensureSeedData(dst);
    await restoreBackup({ db: dst, cipher: createWebCipher() }, tampered);
    expect(createStoryReviewRepo(dst).get('r-trimmed')).toMatchObject({
      status: 'invalidated', title: '', content: '', invalidReason: 'source-set-incomplete',
    });
    expect(createStoryReviewRepo(dst).get('r-trimmed')?.sources).toHaveLength(1);
  });

  it(`v12 缺回顾文件按空恢复且不删除本地新增；schema ${CURRENT_BACKUP_SCHEMA_VERSION + 1} 拒绝`, async () => {
    dst = createDatabase(dstPath);
    ensureSeedData(dst);
    createStoryEventRepo(dst).insert({ id: 'local', sourceType: 'performance',
      sourceKey: 'performance:local', sourceEventId: 'local', eventType: 'scene',
      title: '本地新增', occurredAt: at, createdAt: at, updatedAt: at });
    createStoryReviewRepo(dst).insert({ id: 'local-review', assistantId: 'builtin-general',
      weekKey: '2026-12-07', weekStart: at, weekEnd: at, status: 'draft',
      title: '本地回顾', content: '不得删除', createdAt: at, updatedAt: at },
    [{ eventId: 'local', memoryId: null, sourceKey: 'performance:local', meetingId: null }]);
    const manifest = {
      backupSchemaVersion: 12, appVersion: '6.21.0', createdAt: at,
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
    expect(pre.tracks.storyReviews).toBe(0);
    await restoreBackup({ db: dst, cipher: createWebCipher() }, archive);
    expect(createStoryEventRepo(dst).getById('local')?.title).toBe('本地新增');
    expect(createStoryReviewRepo(dst).get('local-review')).toMatchObject({
      title: '本地回顾', content: '不得删除',
    });

    const future = await packManifestArchive({
      ...manifest,
      backupSchemaVersion: CURRENT_BACKUP_SCHEMA_VERSION + 1,
    });
    await expect(restoreBackup({ db: dst, cipher: createWebCipher() }, future)).rejects.toThrow(/高于当前/);
    expect((await precheckBackup(future)).compatible).toBe(false);
  });
});
