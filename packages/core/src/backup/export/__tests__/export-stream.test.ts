import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createDatabase, type DatabaseInstance } from '@wbfm/database';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { createWebCipher } from '../../../secrets/cipher';
import { exportBackupToFile } from '../export';
import { collectTarEntries } from './export-test-helpers';
import { isEncryptedArchive, openArchive } from '../../portability/archive-cipher';
import { serializeAttachmentsTrack } from '../../portability/export/export-attachments';
import { precheckBackup } from '../../restore/restore-precheck';

const ATTACHMENT_BYTES = Buffer.from('REL-06 streaming attachment payload '.repeat(1024), 'utf8');

describe('REL-06 流式导出（tar.gz 写文件 + 可选流式加密）', () => {
  let db: DatabaseInstance;
  let tempRoot: string;
  let deps: { db: DatabaseInstance; cipher: ReturnType<typeof createWebCipher> };

  beforeEach(() => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-export-stream-'));
    setDataRootForTest(tempRoot);
    db = createDatabase(':memory:');
    deps = { db, cipher: createWebCipher() };
    mkdirSync(join(tempRoot, 'attachments'), { recursive: true });
    writeFileSync(join(tempRoot, 'attachments', 'blob-1.bin'), ATTACHMENT_BYTES);
    db.prepare(
      `INSERT INTO attachments(id, filename, mime_type, byte_size, storage_path, content_hash, created_at)
       VALUES ('att-stream', 'blob-1.bin', 'application/octet-stream', ?, 'blob-1.bin', 'hash', '2026-01-01')`,
    ).run(ATTACHMENT_BYTES.length);
  });

  afterEach(() => {
    db.close();
    resetDataRootForTest();
    rmSync(tempRoot, { recursive: true, force: true });
  });

  it('附件轨只收集路径/大小时不读入二进制；流式导出文件与内存归档条目一致', async () => {
    const metadataOnly = serializeAttachmentsTrack(db, tempRoot, undefined, {
      readBinaries: false,
    });
    expect(metadataOnly.binaries).toEqual([]);
    expect(metadataOnly.fileEntries).toHaveLength(1);
    expect(metadataOnly.fileEntries[0]).toMatchObject({
      name: 'attachments/blob-1.bin',
      size: ATTACHMENT_BYTES.length,
    });
    expect(metadataOnly.totalBytes).toBe(ATTACHMENT_BYTES.length);

    const outputPath = join(tempRoot, 'nested', 'stream.tar.gz');
    const result = await exportBackupToFile(deps, {
      tracks: ['attachments'],
      outputPath,
    });
    expect(result.encrypted).toBe(false);
    expect(result.filePath).toBe(outputPath);
    expect(existsSync(outputPath)).toBe(true);
    expect(statSync(outputPath).size).toBe(result.size);
    expect(result.manifest.tracks.attachments).toMatchObject({
      entryCount: 1,
      totalBytes: ATTACHMENT_BYTES.length,
    });

    const files = await collectTarEntries(readFileSync(outputPath));
    expect(files['manifest.json']).toBeDefined();
    expect(files['attachments.json']).toContain('att-stream');
    expect(files['attachments/blob-1.bin']).toBe(ATTACHMENT_BYTES.toString('utf8'));
  });

  it('流式加密导出生成同格式 WBFM-ENC1，密文不含附件明文且可被预检/解密', async () => {
    const password = 'stream-password-8';
    const outputPath = join(tempRoot, 'stream.tar.gz.enc');
    const result = await exportBackupToFile(deps, {
      tracks: ['attachments'],
      password,
      outputPath,
    });
    expect(result.encrypted).toBe(true);
    expect(result.filePath).toBe(outputPath);
    expect(existsSync(`${outputPath}.plain.tmp`)).toBe(false);

    const sealed = readFileSync(outputPath);
    expect(isEncryptedArchive(sealed)).toBe(true);
    expect(sealed.includes(Buffer.from('REL-06 streaming attachment payload'))).toBe(false);
    expect(statSync(outputPath).size).toBe(result.size);
    const plain = openArchive(sealed, password);
    expect(plain.subarray(0, 2)).toEqual(Buffer.from([0x1f, 0x8b]));
    const files = await collectTarEntries(plain);
    expect(files['attachments/blob-1.bin']).toBe(ATTACHMENT_BYTES.toString('utf8'));

    const precheck = await precheckBackup(sealed, { password });
    expect(precheck.compatible).toBe(true);
    expect(precheck.tracks.attachments).toBe(1);
  });
});
