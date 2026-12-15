import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '../../../../secrets/cipher';
import { exportBackup } from '../../../export/export';
import { serializeEventsTrack } from '../../../export/export-events-track';
import { extractArchiveFull } from '../../restore-archive';
import { restoreBackup } from '../../restore';
import { insertMotionRow } from './fixtures';

describe('坏 performance 不拖垮导出', () => {
  let db: DatabaseInstance;
  let target: DatabaseInstance;
  let tempRoot: string;

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-motion-corrupt-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    target = createDatabase(':memory:');
  });

  afterEach(() => {
    db.close();
    target.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('超深 performance JSON 在导出时降级而不是拖垮整份 events', () => {
    let deep = '{"leaf":1}';
    for (let i = 0; i < 5_000; i += 1) deep = `{"nested":${deep}}`;
    insertMotionRow(db, { id: 'deep', fileRef: 'deep.vrma', performanceJson: deep });
    insertMotionRow(db, { id: 'good', fileRef: 'good.vrma' });

    const payload = serializeEventsTrack(db);
    const rows = JSON.parse(payload.files['motionAssets.json']!) as Array<{
      id: string; performanceValid: boolean; performance: unknown;
    }>;
    expect(rows.find((row) => row.id === 'deep')?.performanceValid).toBe(false);
    expect(rows.find((row) => row.id === 'good')?.performanceValid).toBe(true);
    expect(() => JSON.stringify(payload.files)).not.toThrow();
  });

  it('坏 JSON 标记 performanceValid=false；恢复跳过该行，其他事件照常完成', async () => {
    insertMotionRow(db, { id: 'bad-json', fileRef: 'bad.vrma', performanceJson: '{bad' });
    insertMotionRow(db, { id: 'array', fileRef: 'array.vrma', performanceJson: '[]' });
    insertMotionRow(db, { id: 'good', fileRef: 'good.vrma' });

    const exported = await exportBackup(
      { db, cipher: createWebCipher() }, { tracks: ['events'] },
    );
    expect(exported.manifest.tracks.events?.motionAssetCount).toBe(3);
    const extracted = await extractArchiveFull(exported.archive);
    const rows = JSON.parse(
      extracted.files.get('motionAssets.json')!.toString('utf-8'),
    ) as Array<{ id: string; performanceValid: boolean; performance: unknown }>;
    expect(rows.filter((row) => row.performanceValid === false).map((row) => row.id).sort())
      .toEqual(['array', 'bad-json']);
    expect(rows.find((row) => row.id === 'good')?.performanceValid).toBe(true);

    const progress: Array<{ processed: number; total: number }> = [];
    await restoreBackup(
      { db: target, cipher: createWebCipher() },
      exported.archive,
      { tracks: ['events'], onProgress: (event) => {
        if (event.track === 'events') progress.push(event);
      } },
    );
    expect(target.prepare('SELECT id FROM motion_assets').all()).toEqual([{ id: 'good' }]);
    expect(progress.at(-1)?.processed).toBe(3);
  });
});
