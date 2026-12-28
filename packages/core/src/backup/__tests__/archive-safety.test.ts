import { existsSync, mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import zlib from 'node:zlib';
import tar from 'tar-stream';
import { afterEach, describe, expect, it } from 'vitest';
import { backupManifestSchema, CURRENT_BACKUP_SCHEMA_VERSION } from '@wbfm/shared/backup';
import { resetDataRootForTest, setDataRootForTest } from '@wbfm/config';
import { extractArchiveFull } from '../restore/restore-archive';
import { packGzipArchive } from '../restore/restore.helpers';
import { writeAttachmentBinaries, writeSkillFolders } from '../portability/restore-post-write';

let tempRoot: string | null = null;

afterEach(() => {
  resetDataRootForTest();
  if (tempRoot) {
    rmSync(tempRoot, { recursive: true, force: true });
    tempRoot = null;
  }
});

describe('备份归档恢复边界（v4.16）', () => {
  it('拒绝 .. 路径穿越条目', async () => {
    const archive = await packGzipArchive([
      { name: 'attachments/../escape.bin', data: 'pwn' },
    ]);
    await expect(extractArchiveFull(archive)).rejects.toThrow(/路径穿越/);
  });

  it('拒绝反斜杠与绝对路径条目', async () => {
    await expect(
      extractArchiveFull(
        await packGzipArchive([{ name: 'attachments\\..\\escape.bin', data: 'x' }]),
      ),
    ).rejects.toThrow(/反斜杠/);
    await expect(
      extractArchiveFull(await packGzipArchive([{ name: '/etc/passwd', data: 'x' }])),
    ).rejects.toThrow(/绝对路径/);
  });

  it('单条解压超过上限时中止（gzip 炸弹）', async () => {
    const big = Buffer.alloc(33 * 1024 * 1024);
    const archive = await packGzipArchive([{ name: 'attachments/big.bin', data: big }]);
    await expect(extractArchiveFull(archive)).rejects.toThrow(/体积超过上限/);
  }, 30_000);

  it('附件落盘拒绝跨层路径', () => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-restore-'));
    setDataRootForTest(tempRoot);
    expect(() =>
      writeAttachmentBinaries([{ name: 'attachments/../escape.bin', data: Buffer.from('x') }]),
    ).toThrow(/非法/);
    expect(existsSync(join(tempRoot, '..', 'escape.bin'))).toBe(false);
  });

  it('技能名非法时跳过，不写出数据根', () => {
    tempRoot = mkdtempSync(join(tmpdir(), 'wbfm-restore-'));
    setDataRootForTest(tempRoot);
    const counts = writeSkillFolders({ skills: [{ name: '../escape', skillJson: '{}' }] }, 1);
    expect(counts).toEqual({ imported: 0, skipped: 1 });
    expect(existsSync(join(tempRoot, '..', 'escape'))).toBe(false);
  });

  it('v7.70：归档目录条目被跳过，不进入文件/附件二进制集合', async () => {
    const manifest = backupManifestSchema.parse({
      backupSchemaVersion: CURRENT_BACKUP_SCHEMA_VERSION,
      appVersion: '7.70.0',
      createdAt: new Date().toISOString(),
      tracks: {
        conversations: { files: 'conversations.json', entryCount: 0 },
        knowledge: { files: 'knowledge.json', knowledgeBaseCount: 0, documentCount: 0 },
        settings: { files: 'settings.json' },
        attachments: { files: 'attachments/', entryCount: 0, totalBytes: 0 },
      },
    });
    const archive = await packWithDirectory('attachments/', JSON.stringify(manifest));
    const result = await extractArchiveFull(archive);
    expect(result.files.has('attachments/')).toBe(false);
    expect(result.binaries).toEqual([]);
    expect(result.manifest.appVersion).toBe('7.70.0');
  });
});

function packWithDirectory(dirName: string, manifestJson: string): Promise<Buffer> {
  const pack = tar.pack();
  pack.entry({ name: dirName, type: 'directory' }, Buffer.alloc(0), () => undefined);
  pack.entry({ name: 'manifest.json' }, manifestJson);
  pack.finalize();
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    pack
      .pipe(zlib.createGzip())
      .on('data', (chunk: Buffer) => chunks.push(chunk))
      .on('end', () => resolve(Buffer.concat(chunks)))
      .on('error', reject);
  });
}
