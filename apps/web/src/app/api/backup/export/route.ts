import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { backupExportRequestSchema } from '@wbfm/shared/backup';
import { exportBackupToFile } from '@wbfm/core/backup';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/**
 * POST /api/backup/export — 全量/增量导出 tar.gz，直接返回二进制文件；可选密码加密。
 * v7.70 REL-06：导出直写临时文件并以文件流回传，不再在内存保留 packed/加密/响应多份副本。
 */
export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(backupExportRequestSchema, await readJsonBody(request));
  const deps = { db: services.db, cipher: services.cipher };
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'wbfm-backup-export-'));
  try {
    const { filePath, manifest, encrypted, report, chain } = await exportBackupToFile(deps, {
      tracks: input.tracks,
      password: input.password,
      mode: input.mode,
      outputPath: path.join(tempDir, 'archive'),
    });

    const suffix = encrypted ? '.tar.gz.enc' : '.tar.gz';
    const filename = `wbfm-backup-${manifest.backupSchemaVersion}-s${chain.sequence}-${manifest.createdAt.replace(/[:.]/g, '-')}${suffix}`;
    const nodeStream = fs.createReadStream(filePath);
    let cleaned = false;
    const cleanup = (): void => {
      if (cleaned) return;
      cleaned = true;
      fs.rmSync(tempDir, { recursive: true, force: true });
    };
    nodeStream.once('close', cleanup);
    nodeStream.once('error', cleanup);
    return new Response(Readable.toWeb(nodeStream) as unknown as BodyInit, {
      headers: {
        'content-type': encrypted ? 'application/octet-stream' : 'application/gzip',
        'content-disposition': `attachment; filename="${filename}"`,
        'x-backup-tracks': input.tracks.join(','),
        'x-backup-report': encodeURIComponent(JSON.stringify(report)),
        'x-backup-kind': chain.kind,
        'x-backup-sequence': String(chain.sequence),
        'x-backup-chain': chain.chainId,
        ...(encrypted ? { 'x-backup-encrypted': '1' } : {}),
      },
    });
  } catch (error) {
    fs.rmSync(tempDir, { recursive: true, force: true });
    throw error;
  }
});
