import fs from 'node:fs';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import tar from 'tar-stream';
import type { BackupManifest } from '@wbfm/shared/backup';
import { ApiError } from '@wbfm/shared/errors';
import { BACKUP_MAX_ARCHIVE_BYTES } from '../export-types';

export interface TarPayloadEntry {
  name: string;
  data: Buffer | string;
}

/** 内存中打包任意条目为 tar.gz（备份归档与产物批量导出共用） */
export function packEntries(entries: TarPayloadEntry[]): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    const pack = tar.pack();
    const gz = zlib.createGzip();

    pack.on('error', reject);
    gz.on('error', reject);
    gz.on('data', (c: unknown) => chunks.push(c as Buffer));
    gz.on('end', () => resolve(Buffer.concat(chunks)));

    for (const entry of entries) pack.entry({ name: entry.name }, entry.data);

    // 先 pipe，再 finalize——pipe 让 tar 输出自动喂给 gz
    pack.pipe(gz);
    pack.finalize();
  });
}

/** 内存中打包 tar.gz——所有 JSON 文件 + 可选二进制附件 */
export function packTarGz(
  files: Record<string, string>,
  binaries: Array<{ name: string; data: Buffer }>,
  manifest: BackupManifest,
): Promise<Buffer> {
  const entries: TarPayloadEntry[] = [
    { name: 'manifest.json', data: JSON.stringify(manifest, null, 2) },
    ...Object.entries(files).map(([name, content]) => ({ name, data: content })),
    ...binaries.map((bin) => ({ name: bin.name, data: bin.data })),
  ];
  return packEntries(entries);
}

export interface StreamAttachmentEntry {
  name: string;
  absolutePath: string;
  size: number;
}

/**
 * v7.70 REL-06：tar.gz 直写文件（附件从磁盘边读边写），不在内存累积 packed Buffer。
 * 写入完成后再校验归档上限；失败/超限时清理临时文件。
 */
export async function packTarGzToFile(
  files: Record<string, string>,
  attachments: StreamAttachmentEntry[],
  manifest: BackupManifest,
  outputPath: string,
): Promise<number> {
  const pack = tar.pack();
  const gzip = zlib.createGzip();
  const out = fs.createWriteStream(outputPath);
  const done = pipeline(pack, gzip, out);
  // 立即挂接拒绝处理，避免写入条目阶段出现未处理拒绝；实际错误在下方 await 抛出
  void done.catch(() => { /* handled by await below */ });
  const writeEntry = (name: string, data: string | Buffer): Promise<void> =>
    new Promise<void>((resolve, reject) => {
      pack.entry({ name }, data, (error) => (error ? reject(error) : resolve()));
    });
  try {
    await writeEntry('manifest.json', JSON.stringify(manifest, null, 2));
    for (const [name, content] of Object.entries(files)) await writeEntry(name, content);
    for (const attachment of attachments) {
      if (attachment.size === 0) {
        await writeEntry(attachment.name, '');
        continue;
      }
      const sink = pack.entry({ name: attachment.name, size: attachment.size });
      await pipeline(fs.createReadStream(attachment.absolutePath), sink);
    }
    pack.finalize();
    await done;
    const size = fs.statSync(outputPath).size;
    if (size > BACKUP_MAX_ARCHIVE_BYTES) {
      fs.rmSync(outputPath, { force: true });
      throw new ApiError(
        'VALIDATION_ERROR',
        `归档大小 ${(size / 1024 / 1024).toFixed(1)}MB 超过上限 ${BACKUP_MAX_ARCHIVE_BYTES / 1024 / 1024}MB，请分批导出`,
      );
    }
    return size;
  } catch (error) {
    pack.destroy();
    gzip.destroy();
    out.destroy();
    await done.catch(() => { /* 已在清理路径，忽略重复错误 */ });
    fs.rmSync(outputPath, { force: true });
    throw error;
  }
}
