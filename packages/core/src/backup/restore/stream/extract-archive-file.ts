/**
 * v7.70 REL-06：从磁盘流式解包恢复归档。
 * 附件条目边解压边写入 staging（或预检时丢弃正文），不再把全部附件二进制留在内存；
 * JSON 轨仍按单条有界缓冲（单条 32MB / 整包 1GB / 条目 10 万），保持与内存解包一致的边界。
 */
import fs from 'node:fs';
import path from 'node:path';
import { Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import zlib from 'node:zlib';
import tar from 'tar-stream';
import { backupManifestSchema, type BackupManifest } from '@wbfm/shared/backup';
import { ApiError } from '@wbfm/shared/errors';
import { assertSafeAttachmentName } from '../../portability/restore-post-write';
import {
  assertSafeEntryName,
  MAX_ENTRIES,
  MAX_ENTRY_BYTES,
  MAX_TOTAL_BYTES,
} from '../restore-archive';
import type { StagedAttachment } from './staging';

export interface ExtractedArchiveFile {
  manifest: BackupManifest;
  files: Map<string, Buffer>;
  attachments: StagedAttachment[];
}

const SIZE_ERROR = `归档解压后体积超过上限（单条 ${MAX_ENTRY_BYTES / 1024 / 1024}MB / 整包 ${MAX_TOTAL_BYTES / 1024 / 1024}MB），已中止恢复`;

export async function extractArchiveFile(
  plainPath: string,
  options: { stagingDir?: string } = {},
): Promise<ExtractedArchiveFile> {
  const stagingDir = options.stagingDir;
  if (stagingDir) fs.mkdirSync(stagingDir, { recursive: true });
  const files = new Map<string, Buffer>();
  const attachments = new Map<string, StagedAttachment>();
  let manifest: BackupManifest | null = null;
  let totalBytes = 0;
  let entryCount = 0;
  let settled = false;

  return new Promise((resolve, reject) => {
    const source = fs.createReadStream(plainPath);
    const gunzip = zlib.createGunzip();
    const extract = tar.extract();

    const fail = (error: unknown): void => {
      if (settled) return;
      settled = true;
      source.destroy();
      gunzip.destroy();
      extract.destroy();
      reject(
        error instanceof ApiError
          ? error
          : new ApiError(
              'VALIDATION_ERROR',
              error instanceof Error ? error.message : '归档解压失败',
            ),
      );
    };

    const account = (chunk: Buffer, counter: { bytes: number }): void => {
      counter.bytes += chunk.length;
      totalBytes += chunk.length;
      if (counter.bytes > MAX_ENTRY_BYTES || totalBytes > MAX_TOTAL_BYTES) {
        throw new ApiError('VALIDATION_ERROR', SIZE_ERROR);
      }
    };

    const done = (next: () => void): void => {
      if (!settled) next();
    };

    extract.on('entry', (header, stream, next) => {
      if (settled) {
        stream.resume();
        return;
      }
      try {
        assertSafeEntryName(header.name);
      } catch (error) {
        fail(error);
        return;
      }
      // 目录条目仅用于归档结构，不进入文件/附件集合
      if (header.type === 'directory' || header.name.endsWith('/')) {
        stream.resume();
        next();
        return;
      }
      entryCount += 1;
      if (entryCount > MAX_ENTRIES) {
        fail(new ApiError('VALIDATION_ERROR', `归档条目数超过上限（${MAX_ENTRIES}）`));
        return;
      }
      const name = header.name;
      const counter = { bytes: 0 };

      if (name.startsWith('attachments/')) {
        let attachName: string;
        try {
          attachName = assertSafeAttachmentName(name);
        } catch (error) {
          fail(new ApiError('VALIDATION_ERROR', error instanceof Error ? error.message : '附件路径非法'));
          return;
        }
        if (!stagingDir) {
          // 预检只记录归档内存在的附件名，正文直接消费丢弃，不落盘、不驻留内存
          void (async () => {
            for await (const chunk of stream) account(chunk as Buffer, counter);
            attachments.set(name, { name, size: counter.bytes });
          })().then(() => done(next), fail);
          return;
        }
        const stagedPath = path.join(stagingDir, attachName);
        const limiter = new Transform({
          transform(chunk: Buffer, _encoding, callback) {
            try {
              account(chunk, counter);
              callback(null, chunk);
            } catch (error) {
              // 先以具体错误（如体积超限）settle，避免 tar-stream 的泛化 error 事件抢先覆盖
              fail(error);
              callback(error as Error);
            }
          },
        });
        void pipeline(stream, limiter, fs.createWriteStream(stagedPath))
          .then(() => {
            attachments.set(name, { name, size: counter.bytes, stagedPath });
            done(next);
          }, fail);
        return;
      }

      void (async () => {
        const chunks: Buffer[] = [];
        for await (const chunk of stream) {
          const buf = chunk as Buffer;
          account(buf, counter);
          chunks.push(buf);
        }
        const full = Buffer.concat(chunks);
        if (name === 'manifest.json') {
          try {
            manifest = backupManifestSchema.parse(JSON.parse(full.toString('utf-8')));
          } catch {
            fail(new ApiError('VALIDATION_ERROR', 'manifest.json schema 校验失败'));
            return;
          }
        } else {
          files.set(name, full);
        }
      })().then(() => done(next), fail);
    });

    extract.on('finish', () => {
      if (settled) return;
      if (!manifest) {
        fail(new ApiError('VALIDATION_ERROR', '归档缺少 manifest.json'));
        return;
      }
      settled = true;
      resolve({ manifest, files, attachments: [...attachments.values()] });
    });
    source.on('error', (error) => fail(new ApiError('VALIDATION_ERROR', error.message || '归档读取失败')));
    gunzip.on('error', () => fail(new ApiError('VALIDATION_ERROR', '归档解压失败')));
    extract.on('error', () => fail(new ApiError('VALIDATION_ERROR', '归档解析失败')));
    source.pipe(gunzip).pipe(extract);
  });
}
