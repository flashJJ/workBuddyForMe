import { createHash, randomBytes } from 'node:crypto';
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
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
import { ApiError } from '@wbfm/shared/errors';
import { createWebCipher } from '../../../../secrets/cipher';
import {
  exportBackupToFile,
  precheckBackupFromFile,
  restoreBackupFromFile,
} from '../../../index';

const PASSWORD = 'correct-horse-8';
const ATTACHMENT_BYTES = Buffer.concat([
  Buffer.from('REL-06 streaming restore payload\r\n\0'),
  randomBytes(256 * 1024),
]);

async function expectApiError(run: () => Promise<unknown>, code: string): Promise<void> {
  try {
    await run();
  } catch (error) {
    expect(error).toBeInstanceOf(ApiError);
    expect((error as ApiError).code).toBe(code);
    return;
  }
  throw new Error(`期望抛出 ${code}`);
}

async function makeArchive(root: string, password?: string): Promise<{
  archivePath: string;
  srcDb: DatabaseInstance;
}> {
  const srcRoot = join(root, 'src');
  mkdirSync(srcRoot, { recursive: true });
  setDataRootForTest(srcRoot);
  const srcDb = createDatabase(':memory:');
  const cipher = createWebCipher();
  const repo = createAttachmentRepository(srcDb);
  const att = repo.create({
    filename: 'blob.bin',
    mimeType: 'application/octet-stream',
    byteSize: ATTACHMENT_BYTES.length,
    contentHash: createHash('sha256').update(ATTACHMENT_BYTES).digest('hex'),
  });
  mkdirSync(join(srcRoot, 'attachments'), { recursive: true });
  writeFileSync(join(srcRoot, 'attachments', att.storage_path), ATTACHMENT_BYTES);
  const archivePath = join(root, password ? 'backup.tar.gz.enc' : 'backup.tar.gz');
  await exportBackupToFile(
    { db: srcDb, cipher } as never,
    { tracks: ['attachments'], outputPath: archivePath, ...(password ? { password } : {}) },
  );
  return { archivePath, srcDb };
}

describe('REL-06 文件流恢复（staging + 事务元数据）', () => {
  let root: string;
  let dbs: DatabaseInstance[];

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-restore-stream-'));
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

  it('明文归档：预检不写数据根；恢复后附件字节一致且 staging 清理', async () => {
    const { archivePath, srcDb } = await makeArchive(root);
    dbs.push(srcDb);

    const precheckRoot = join(root, 'precheck-root');
    mkdirSync(precheckRoot, { recursive: true });
    setDataRootForTest(precheckRoot);
    const pre = await precheckBackupFromFile(archivePath);
    expect(pre.compatible).toBe(true);
    expect(pre.verification.missingAttachments).toEqual([]);
    expect(readdirSync(precheckRoot)).toEqual([]);

    const dstRoot = join(root, 'dst');
    mkdirSync(dstRoot, { recursive: true });
    setDataRootForTest(dstRoot);
    const dstDb = createDatabase(':memory:');
    dbs.push(dstDb);
    const result = await restoreBackupFromFile(
      { db: dstDb, cipher: createWebCipher() } as never,
      archivePath,
      { tracks: ['attachments'] },
    );

    expect(result.imported.attachments).toBe(1);
    expect(result.verification.missingAttachments).toEqual([]);
    const rows = createAttachmentRepository(dstDb).list();
    expect(rows).toHaveLength(1);
    expect(readFileSync(join(dstRoot, 'attachments', rows[0]!.storage_path)).equals(ATTACHMENT_BYTES)).toBe(true);
    expect(existsSync(join(dstRoot, '.restore-staging'))).toBe(false);
  });

  it('加密归档：缺失/错误/篡改密码失败不污染目标，正确密码可恢复', async () => {
    const { archivePath, srcDb } = await makeArchive(root, PASSWORD);
    dbs.push(srcDb);
    const dstRoot = join(root, 'dst');
    mkdirSync(dstRoot, { recursive: true });
    setDataRootForTest(dstRoot);
    const dstDb = createDatabase(':memory:');
    dbs.push(dstDb);
    const deps = { db: dstDb, cipher: createWebCipher() } as never;

    await expectApiError(
      () => restoreBackupFromFile(deps, archivePath, { tracks: ['attachments'] }),
      'BACKUP_PASSWORD_REQUIRED',
    );
    await expectApiError(
      () => restoreBackupFromFile(deps, archivePath, { tracks: ['attachments'], password: 'wrong-pass-88' }),
      'BACKUP_PASSWORD_INVALID',
    );

    const tamperedPath = join(root, 'tampered.enc');
    const tampered = readFileSync(archivePath);
    const last = tampered.length - 1;
    tampered.writeUInt8(tampered.readUInt8(last) ^ 0xff, last);
    writeFileSync(tamperedPath, tampered);
    await expectApiError(
      () => restoreBackupFromFile(deps, tamperedPath, { tracks: ['attachments'], password: PASSWORD }),
      'BACKUP_PASSWORD_INVALID',
    );
    expect(createAttachmentRepository(dstDb).list()).toHaveLength(0);
    expect(existsSync(join(dstRoot, 'attachments'))).toBe(false);
    expect(existsSync(join(dstRoot, '.restore-staging'))).toBe(false);

    await expectApiError(
      () => precheckBackupFromFile(archivePath, { password: 'wrong-pass-88' }),
      'BACKUP_PASSWORD_INVALID',
    );
    const pre = await precheckBackupFromFile(archivePath, { password: PASSWORD });
    expect(pre.compatible).toBe(true);

    const result = await restoreBackupFromFile(deps, archivePath, {
      tracks: ['attachments'],
      password: PASSWORD,
    });
    expect(result.imported.attachments).toBe(1);
    const rows = createAttachmentRepository(dstDb).list();
    expect(readFileSync(join(dstRoot, 'attachments', rows[0]!.storage_path)).equals(ATTACHMENT_BYTES)).toBe(true);
    expect(existsSync(join(dstRoot, '.restore-staging'))).toBe(false);
  });

  it('REL-05 文件流路径：目标 attachments 目录不可创建时 DB 不留坏行且 staging 清理', async () => {
    const { archivePath, srcDb } = await makeArchive(root);
    dbs.push(srcDb);
    const dstRoot = join(root, 'dst');
    mkdirSync(dstRoot, { recursive: true });
    writeFileSync(join(dstRoot, 'attachments'), 'not-a-directory');
    setDataRootForTest(dstRoot);
    const dstDb = createDatabase(':memory:');
    dbs.push(dstDb);

    await expect(
      restoreBackupFromFile(
        { db: dstDb, cipher: createWebCipher() } as never,
        archivePath,
        { tracks: ['attachments'] },
      ),
    ).rejects.toThrow();

    expect(createAttachmentRepository(dstDb).list()).toHaveLength(0);
    expect(existsSync(join(dstRoot, '.restore-staging'))).toBe(false);
  });

  it('只选 settings 轨时不提升附件，也不创建 attachments 目录', async () => {
    const { archivePath, srcDb } = await makeArchive(root);
    dbs.push(srcDb);
    const dstRoot = join(root, 'dst');
    mkdirSync(dstRoot, { recursive: true });
    setDataRootForTest(dstRoot);
    const dstDb = createDatabase(':memory:');
    dbs.push(dstDb);
    await restoreBackupFromFile(
      { db: dstDb, cipher: createWebCipher() } as never,
      archivePath,
      { tracks: ['settings'] },
    );
    expect(existsSync(join(dstRoot, 'attachments'))).toBe(false);
    expect(existsSync(join(dstRoot, '.restore-staging'))).toBe(false);
  });
});
