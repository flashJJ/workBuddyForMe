import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAttachmentRepository,
  createDatabase,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '../../secrets';
import { createAttachmentService } from '../../services/assistant/attachment-service';
import { exportBackup, restoreBackup } from '../index';

/**
 * v7.70 REL-05：恢复先把附件/技能文件落盘，再提交 DB 事务。
 * 目标 attachments 目录不可创建时，恢复必须失败且 DB 不留“有行无文件”的坏记录。
 */
describe('备份恢复：文件落盘失败不留下坏附件行（REL-05）', () => {
  let srcRoot: string;
  let dstRoot: string;
  let srcDb: DatabaseInstance | null = null;
  let dstDb: DatabaseInstance | null = null;

  beforeEach(() => {
    srcRoot = mkdtempSync(join(tmpdir(), 'wbfm-restore-src-'));
    dstRoot = mkdtempSync(join(tmpdir(), 'wbfm-restore-dst-'));
  });

  afterEach(() => {
    srcDb?.close();
    dstDb?.close();
    resetDataRootForTest();
    for (const dir of [srcRoot, dstRoot]) {
      try {
        rmSync(dir, { recursive: true, force: true });
      } catch {
        /* Windows 句柄延迟回收，留给系统清理 */
      }
    }
  });

  it('目标 attachments 目录不可创建时：restore 抛错，目标库附件行不增加', async () => {
    setDataRootForTest(srcRoot);
    srcDb = createDatabase(':memory:');
    const cipher = createWebCipher();
    const attachments = createAttachmentService({ db: srcDb, cipher } as never);
    const png = Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==',
      'base64',
    );
    attachments.save({ filename: 'shot.png', mimeType: 'image/png', buffer: png });
    const exported = await exportBackup({ db: srcDb, cipher } as never, { tracks: ['attachments'] });

    setDataRootForTest(dstRoot);
    // 同名普通文件占位：mkdirSync(<root>/attachments, {recursive:true}) 必然失败
    writeFileSync(join(dstRoot, 'attachments'), 'not-a-directory');
    dstDb = createDatabase(':memory:');

    await expect(
      restoreBackup({ db: dstDb, cipher } as never, exported.archive, { tracks: ['attachments'] }),
    ).rejects.toThrow();

    const rows = createAttachmentRepository(dstDb).list();
    expect(rows).toHaveLength(0);
    expect(existsSync(join(dstRoot, 'attachments'))).toBe(true);
    // 目标根仍保留占位文件，说明失败发生在 DB 事务提交之前
    expect(existsSync(join(dstRoot, 'attachments', rows[0]?.storage_path ?? 'missing'))).toBe(false);
  });
});
