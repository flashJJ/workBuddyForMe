import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { backupManifestSchema, CURRENT_BACKUP_SCHEMA_VERSION } from '@wbfm/shared/backup';
import { extractArchiveFile } from '../../stream/extract-archive-file';
import { packGzipArchive } from '../../restore.helpers';

const MANIFEST = backupManifestSchema.parse({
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

describe('REL-06 流式解包边界', () => {
  let root: string;

  beforeEach(() => {
    root = mkdtempSync(join(tmpdir(), 'wbfm-extract-stream-'));
  });

  afterEach(() => {
    rmSync(root, { recursive: true, force: true });
  });

  async function writeArchive(entries: Array<{ name: string; data: string | Buffer }>): Promise<string> {
    const archivePath = join(root, `archive-${Date.now()}-${Math.random().toString(16).slice(2)}.tar.gz`);
    writeFileSync(archivePath, await packGzipArchive(entries));
    return archivePath;
  }

  it('路径穿越与非法附件 basename 均在流式解压阶段拒绝', async () => {
    const traversal = await writeArchive([
      { name: 'attachments/../escape.bin', data: 'pwn' },
    ]);
    const stagingA = join(root, 'stage-a');
    await expect(extractArchiveFile(traversal, { stagingDir: stagingA })).rejects.toThrow(/路径穿越/);
    expect(existsSync(join(root, 'escape.bin'))).toBe(false);

    const nested = await writeArchive([
      { name: 'manifest.json', data: JSON.stringify(MANIFEST) },
      { name: 'attachments/sub/blob.bin', data: 'nested' },
    ]);
    const stagingB = join(root, 'stage-b');
    await expect(extractArchiveFile(nested, { stagingDir: stagingB })).rejects.toThrow(/附件路径非法/);
    expect(existsSync(join(stagingB, 'sub', 'blob.bin'))).toBe(false);
  });

  it('附件边解压边写 staging（字节一致）；预检模式丢弃正文只保留名称/大小', async () => {
    const payload = Buffer.concat([Buffer.from('prefix\r\n'), Buffer.alloc(64 * 1024, 0xa5), Buffer.from('\0tail')]);
    const archivePath = await writeArchive([
      { name: 'manifest.json', data: JSON.stringify(MANIFEST) },
      { name: 'settings.json', data: '[]' },
      { name: 'attachments/blob.bin', data: payload },
    ]);
    const stagingDir = join(root, 'stage');
    const staged = await extractArchiveFile(archivePath, { stagingDir });
    const attachment = staged.attachments.find((item) => item.name === 'attachments/blob.bin');
    expect(attachment).toMatchObject({ size: payload.length });
    expect(readFileSync(attachment!.stagedPath!).equals(payload)).toBe(true);
    expect(staged.files.has('settings.json')).toBe(true);

    const discarded = await extractArchiveFile(archivePath);
    expect(discarded.attachments).toHaveLength(1);
    expect(discarded.attachments[0]!.name).toBe('attachments/blob.bin');
    expect(discarded.attachments[0]!.size).toBe(payload.length);
    expect(discarded.attachments[0]!.stagedPath).toBeUndefined();
  });

  it('单条附件超过解压上限时中止（流式路径也执行 32MB 限制）', async () => {
    const archivePath = await writeArchive([
      { name: 'manifest.json', data: JSON.stringify(MANIFEST) },
      { name: 'attachments/big.bin', data: Buffer.alloc(33 * 1024 * 1024) },
    ]);
    const stagingDir = join(root, 'stage-big');
    await expect(extractArchiveFile(archivePath, { stagingDir })).rejects.toThrow(/体积超过上限/);
  }, 30_000);
});
