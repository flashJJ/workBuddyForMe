import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '../../../../secrets/cipher';
import { exportBackup } from '../../../export/export';
import { packTarGz } from '../../../export/export-archive';
import { eventsTotal } from '../../../portability/export/incremental-filter';
import { extractArchiveFull } from '../../restore-archive';
import { precheckBackup, restoreBackup } from '../../restore';
import { getMotionRow, insertMotionRow } from './fixtures';

describe('motionAssets 完整备份链', () => {
  let srcDb: DatabaseInstance;
  let dstDb: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-motion-backup-'));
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

  it('export→precheck→restore 保留旧列与 v074 字段，计数/warning 正确且不含二进制', async () => {
    insertMotionRow(srcDb);
    const exported = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['events'] },
    );
    expect(exported.manifest.tracks.events?.motionAssetCount).toBe(1);
    expect(exported.report.tracks.find((row) => row.track === 'events')?.entryCount).toBe(1);

    const extracted = await extractArchiveFull(exported.archive);
    const payload = JSON.parse(extracted.files.get('motionAssets.json')!.toString('utf-8'));
    expect(payload).toHaveLength(1);
    expect(payload[0]).toMatchObject({
      id: 'motion-1', name: '待机动作', fileRef: 'motion-1.vrma', byteLength: 2048,
      source: 'user-import', note: '旧列备注', entryKey: 'idle.combo',
      segment: 'b_loop', mood: 'good', minRelationshipLevel: 2,
      canonicalId: 'vrma:motion-1', checksum: 'a'.repeat(64),
      performance: { sourceKind: 'vrma', reviewStatus: 'acquired', access: ['local'] },
      performanceValid: true,
      createdAt: '2026-12-01T08:00:00.000Z', updatedAt: '2026-12-02T08:00:00.000Z',
    });
    expect(payload[0]).not.toHaveProperty('performance_json');
    expect([...extracted.files.keys()].some((name) => name.endsWith('.vrma'))).toBe(false);
    expect(extracted.binaries).toEqual([]);

    const precheck = await precheckBackup(exported.archive);
    expect(precheck.warnings.some((warning) =>
      warning.includes('VRMA') && warning.includes('1') && warning.includes('重新导入'),
    )).toBe(true);

    const progress: Array<{ processed: number; total: number }> = [];
    const result = await restoreBackup(
      { db: dstDb, cipher: createWebCipher() },
      exported.archive,
      { tracks: ['events'], onProgress: (event) => {
        if (event.track === 'events') progress.push(event);
      } },
    );
    expect(progress.at(-1)).toEqual({
      track: 'events',
      processed: 1,
      total: eventsTotal(exported.manifest.tracks.events!),
    });
    expect(result.imported).not.toHaveProperty('motionAssets');
    expect(result.imported.events).toBe(0);
    expect(getMotionRow(dstDb, 'motion-1')).toMatchObject({
      name: '待机动作', file_ref: 'motion-1.vrma', byte_length: 2048,
      source: 'user-import', note: '旧列备注', entry_key: 'idle.combo',
      segment: 'b_loop', mood: 'good', min_relationship_level: 2,
      canonical_id: 'vrma:motion-1', checksum: 'a'.repeat(64),
      performance_json: JSON.stringify({
        sourceKind: 'vrma', reviewStatus: 'acquired', access: ['local'],
      }),
      created_at: '2026-12-01T08:00:00.000Z',
      updated_at: '2026-12-02T08:00:00.000Z',
    });

    await restoreBackup(
      { db: dstDb, cipher: createWebCipher() },
      exported.archive,
      { tracks: ['events'] },
    );
    expect(dstDb.prepare('SELECT COUNT(*) AS n FROM motion_assets').get()).toEqual({ n: 1 });
  });

  it('未显式传 tracks 时仅凭 motionAssets.json/count 也会自动选择 events 并恢复', async () => {
    insertMotionRow(srcDb);
    const exported = await exportBackup(
      { db: srcDb, cipher: createWebCipher() }, { tracks: ['events'] },
    );
    const result = await restoreBackup(
      { db: dstDb, cipher: createWebCipher() }, exported.archive,
    );
    expect(result.imported.events).toBe(0);
    expect(getMotionRow(dstDb, 'motion-1')).toMatchObject({ file_ref: 'motion-1.vrma' });
  });

  it('旧归档缺 motionAssets.json 与可选 count：预检/恢复均不报错', async () => {
    insertMotionRow(srcDb);
    const exported = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['events'] },
    );
    const extracted = await extractArchiveFull(exported.archive);
    const files = Object.fromEntries(
      [...extracted.files].map(([name, content]) => [name, content.toString('utf-8')]),
    );
    delete files['motionAssets.json'];
    const legacyManifest = structuredClone(exported.manifest);
    delete legacyManifest.tracks.events?.motionAssetCount;
    const archive = await packTarGz(files, extracted.binaries, legacyManifest);

    const precheck = await precheckBackup(archive);
    expect(precheck.warnings.some((warning) => warning.includes('VRMA'))).toBe(false);
    await expect(restoreBackup(
      { db: dstDb, cipher: createWebCipher() }, archive, { tracks: ['events'] },
    )).resolves.toBeTruthy();
    expect(dstDb.prepare('SELECT COUNT(*) AS n FROM motion_assets').get()).toEqual({ n: 0 });
  });

  it('motionAssets.json 损坏时真实恢复在事务前抛归档级 VALIDATION_ERROR', async () => {
    insertMotionRow(srcDb);
    const exported = await exportBackup(
      { db: srcDb, cipher: createWebCipher() },
      { tracks: ['events'] },
    );
    const extracted = await extractArchiveFull(exported.archive);
    const files = Object.fromEntries(
      [...extracted.files].map(([name, content]) => [name, content.toString('utf-8')]),
    );
    files['motionAssets.json'] = '{broken-json';
    const archive = await packTarGz(files, extracted.binaries, extracted.manifest);

    await expect(restoreBackup(
      { db: dstDb, cipher: createWebCipher() }, archive, { tracks: ['events'] },
    )).rejects.toMatchObject({ code: 'VALIDATION_ERROR', message: expect.stringContaining('motionAssets.json') });
    expect(dstDb.prepare('SELECT COUNT(*) AS n FROM motion_assets').get()).toEqual({ n: 0 });
  });
});
