/** 备份导出终态收敛：manifest/打包/加密/落盘/历史登记（批次 19 从 export.ts 外提，守 260 行预警） */
import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import {
  CURRENT_BACKUP_SCHEMA_VERSION,
  backupManifestSchema,
  type BackupHistoryEntry,
  type BackupManifest,
} from '@wbfm/shared/backup';
import { ApiError } from '@wbfm/shared/errors';
import type { ServiceDeps } from '../../../services/base/deps';
import { getAppVersion } from '../../app-version';
import { packTarGz, packTarGzToFile, type StreamAttachmentEntry } from '../export-archive';
import { sealArchive, sealArchiveToFile } from '../../portability/archive-cipher';
import { chainInfoFromManifest } from '../../portability/chain/chain-info';
import { appendBackupHistory } from '../../portability/chain/backup-registry';
import type { ExportReporter } from '../../portability/export/export-report';
import {
  BACKUP_MAX_ARCHIVE_BYTES,
  type BackupExportFileResult,
  type BackupExportOptions,
  type BackupExportResult,
} from '../../export-types';

interface FinalizeBackupExportInput {
  deps: ServiceDeps;
  options: BackupExportOptions;
  files: Record<string, string>;
  attachmentsToPack: Array<{ name: string; data: Buffer }>;
  manifestPartial: BackupManifest['tracks'];
  startedAt: string;
  dataRoot: string;
  mode: 'full' | 'incremental';
  parent: BackupHistoryEntry | null;
  reporter: ExportReporter;
}

interface ManifestInput {
  startedAt: string;
  dataRoot: string;
  mode: 'full' | 'incremental';
  parent: BackupHistoryEntry | null;
  manifestPartial: BackupManifest['tracks'];
}

function createManifest(input: ManifestInput): BackupManifest {
  const archiveId = randomUUID();
  return backupManifestSchema.parse({
    backupSchemaVersion: CURRENT_BACKUP_SCHEMA_VERSION,
    appVersion: getAppVersion(),
    createdAt: new Date().toISOString(),
    startedAt: input.startedAt,
    sourceDataRoot: input.dataRoot,
    archiveId,
    kind: input.mode,
    chainId: input.parent?.chainId ?? archiveId,
    sequence: input.parent ? input.parent.sequence + 1 : 0,
    ...(input.parent ? { parentArchiveId: input.parent.archiveId } : {}),
    tracks: input.manifestPartial,
  });
}

export async function finalizeBackupExport(input: FinalizeBackupExportInput): Promise<BackupExportResult> {
  const { deps, options, files, attachmentsToPack, manifestPartial, startedAt, dataRoot, mode, parent, reporter } = input;
  const manifest = createManifest({ startedAt, dataRoot, mode, parent, manifestPartial });

  const packed = await packTarGz(files, attachmentsToPack, manifest);

  // 上限按加密前的归档大小判断（加密在整包缓冲上完成，不引入流式依赖）
  if (packed.length > BACKUP_MAX_ARCHIVE_BYTES) {
    throw new ApiError(
      'VALIDATION_ERROR',
      `归档大小 ${(packed.length / 1024 / 1024).toFixed(1)}MB 超过上限 ${BACKUP_MAX_ARCHIVE_BYTES / 1024 / 1024}MB，请分批导出`,
    );
  }

  const encrypted = typeof options.password === 'string' && options.password.length > 0;
  const archive = encrypted ? sealArchive(packed, options.password!) : packed;

  if (options.outputPath) {
    fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
    fs.writeFileSync(options.outputPath, archive);
  }

  const report = reporter.finish(archive.length, encrypted);
  const chain = chainInfoFromManifest(manifest);
  // v2.34：登记到 meta（不进入备份），供下一次增量取基线、设置页展示历史
  appendBackupHistory(deps.db, {
    ...chain,
    at: manifest.createdAt,
    trackCount: report.tracks.length,
    totalBytes: report.totalBytes,
    encrypted,
  });

  return { archive, manifest, size: archive.length, encrypted, report, chain };
}

interface FinalizeBackupExportFileInput {
  deps: ServiceDeps;
  options: BackupExportOptions & { outputPath: string };
  files: Record<string, string>;
  attachments: StreamAttachmentEntry[];
  manifestPartial: BackupManifest['tracks'];
  startedAt: string;
  dataRoot: string;
  mode: 'full' | 'incremental';
  parent: BackupHistoryEntry | null;
  reporter: ExportReporter;
}

/**
 * v7.70 REL-06：流式终态收敛。
 * 附件从磁盘边读边写 tar.gz；可选加密直接流式写 WBFM-ENC1 文件；不在内存保留 packed/加密副本。
 */
export async function finalizeBackupExportToFile(
  input: FinalizeBackupExportFileInput,
): Promise<BackupExportFileResult> {
  const { deps, options, files, attachments, manifestPartial, startedAt, dataRoot, mode, parent, reporter } = input;
  const manifest = createManifest({ startedAt, dataRoot, mode, parent, manifestPartial });
  const rawBytes =
    Object.values(files).reduce((sum, content) => sum + Buffer.byteLength(content, 'utf8'), 0) +
    attachments.reduce((sum, item) => sum + item.size, 0) +
    Buffer.byteLength(JSON.stringify(manifest), 'utf8');
  if (rawBytes > BACKUP_MAX_ARCHIVE_BYTES) {
    throw new ApiError(
      'VALIDATION_ERROR',
      `备份原始数据约 ${(rawBytes / 1024 / 1024).toFixed(1)}MB，超过单次导出上限 ${BACKUP_MAX_ARCHIVE_BYTES / 1024 / 1024}MB；请分批/分轨导出`,
    );
  }

  fs.mkdirSync(path.dirname(options.outputPath), { recursive: true });
  const encrypted = typeof options.password === 'string' && options.password.length > 0;
  const plainPath = encrypted ? `${options.outputPath}.plain.tmp` : options.outputPath;
  let size = 0;
  try {
    await packTarGzToFile(files, attachments, manifest, plainPath);
    if (encrypted) {
      size = await sealArchiveToFile(plainPath, options.outputPath, options.password!);
      fs.rmSync(plainPath, { force: true });
    } else {
      size = fs.statSync(plainPath).size;
    }
  } catch (error) {
    fs.rmSync(plainPath, { force: true });
    if (plainPath !== options.outputPath) fs.rmSync(options.outputPath, { force: true });
    throw error;
  }

  const report = reporter.finish(size, encrypted);
  const chain = chainInfoFromManifest(manifest);
  appendBackupHistory(deps.db, {
    ...chain,
    at: manifest.createdAt,
    trackCount: report.tracks.length,
    totalBytes: report.totalBytes,
    encrypted,
  });
  return { filePath: options.outputPath, manifest, size, encrypted, report, chain };
}
