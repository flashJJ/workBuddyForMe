/**
 * v7.70 REL-06 收尾：组合入口一次解密/解压同时产出 precheck 与 restore 结果。
 */
import { createHash } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  createAttachmentRepository,
  createDatabase,
  type DatabaseInstance,
} from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import type { BackupManifest } from '@wbfm/shared/backup';
import { ApiError } from '@wbfm/shared/errors';
import { createWebCipher } from '../../../../secrets/cipher';
import { exportBackupToFile, packTarGz, precheckAndRestoreFromFile } from '../../../index';

const PASSWORD = 'correct-horse-8';
const ATTACHMENT_BYTES = Buffer.from('REL-06 combined precheck+restore payload\0\r\n');

async function makeArchive(
  root: string,
  password: string,
): Promise<{ archivePath: string; srcDb: DatabaseInstance }> {
  const srcRoot = join(root, 'src');
  mkdirSync(srcRoot, { recursive: true });
  setDataRootForTest(srcRoot);
  const srcDb = createDatabase(':memory:');
  const att = createAttachmentRepository(srcDb).create({
    filename: 'blob.bin',
    mimeType: 'application/octet-stream',
    byteSize: ATTACHMENT_BYTES.length,
    contentHash: createHash('sha256').update(ATTACHMENT_BYTES).digest('hex'),
  });
  mkdirSync(join(srcRoot, 'attachments'), { recursive: true });
  writeFileSync(join(srcRoot, 'attachments', att.storage_path), ATTACHMENT_BYTES);
  const archivePath = join(root, 'backup.tar.gz.enc');
  await exportBackupToFile(
    { db: srcDb, cipher: createWebCipher() } as never,
    { tracks: ['attachments'], outputPath: archivePath, password },
  );
  return { archivePath, srcDb };
}

describe('REL-06 precheckAndRestoreFromFile（一次解密/解压复用）', () => {
  let root: string;
  let dbs: DatabaseInstance[];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-precheck-restore-'));
    dbs = [];
  });

  afterEach(() => {
    for (const db of dbs) {
      try {
        db.close();
      } catch {
        /* 已关闭 */
      }
    }
    resetDataRootForTest();
    rmSync(root, { recursive: true, force: true });
  });

  it('加密归档：一次解密/解压同时产出 precheck 与恢复，附件字节一致且 staging 清理', async () => {
    const { archivePath, srcDb } = await makeArchive(root, PASSWORD);
    dbs.push(srcDb);
    const dstRoot = join(root, 'dst');
    mkdirSync(dstRoot, { recursive: true });
    setDataRootForTest(dstRoot);
    const dstDb = createDatabase(':memory:');
    dbs.push(dstDb);

    const { precheck, result } = await precheckAndRestoreFromFile(
      { db: dstDb, cipher: createWebCipher() } as never,
      archivePath,
      { tracks: ['attachments'], password: PASSWORD },
    );
    expect(precheck.compatible).toBe(true);
    expect(precheck.tracks.attachments).toBe(1);
    expect(precheck.verification.missingAttachments).toEqual([]);
    expect(result.imported.attachments).toBe(1);
    const rows = createAttachmentRepository(dstDb).list();
    expect(rows).toHaveLength(1);
    expect(readFileSync(join(dstRoot, 'attachments', rows[0]!.storage_path)).equals(ATTACHMENT_BYTES)).toBe(true);
    expect(existsSync(join(dstRoot, '.restore-staging'))).toBe(false);
  });

  it('版本不兼容：抛 VALIDATION_ERROR 并携带 precheck，不写库且 staging 清理', async () => {
    const futureManifest = {
      backupSchemaVersion: 99,
      appVersion: '0.4.0',
      createdAt: new Date().toISOString(),
      tracks: {
        conversations: { files: '', entryCount: 0 },
        knowledge: { files: '', knowledgeBaseCount: 0, documentCount: 0 },
        settings: { files: '' },
        attachments: { files: '', entryCount: 0, totalBytes: 0 },
      },
    } as unknown as BackupManifest;
    const archivePath = join(root, 'incompatible.tar.gz');
    writeFileSync(archivePath, await packTarGz({}, [], futureManifest));

    const dstRoot = join(root, 'dst');
    mkdirSync(dstRoot, { recursive: true });
    setDataRootForTest(dstRoot);
    const dstDb = createDatabase(':memory:');
    dbs.push(dstDb);

    let caught: unknown;
    try {
      await precheckAndRestoreFromFile(
        { db: dstDb, cipher: createWebCipher() } as never,
        archivePath,
      );
    } catch (error) {
      caught = error;
    }
    expect(caught).toBeInstanceOf(ApiError);
    const apiError = caught as ApiError;
    const details = apiError.details as { precheck?: { compatible?: boolean } } | undefined;
    expect(apiError.code).toBe('VALIDATION_ERROR');
    expect(apiError.message).toContain('备份版本不兼容');
    expect(details?.precheck?.compatible).toBe(false);
    expect(createAttachmentRepository(dstDb).list()).toHaveLength(0);
    expect(existsSync(join(dstRoot, 'attachments'))).toBe(false);
    expect(existsSync(join(dstRoot, '.restore-staging'))).toBe(false);
  });
});
