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
import { packTarGz } from '../export-archive';
import { sealArchive } from '../../portability/archive-cipher';
import { chainInfoFromManifest } from '../../portability/chain/chain-info';
import { appendBackupHistory } from '../../portability/chain/backup-registry';
import type { ExportReporter } from '../../portability/export/export-report';
import {
  BACKUP_MAX_ARCHIVE_BYTES,
  type BackupExportOptions,
  type BackupExportResult,
} from '../../export-types';

export interface FinalizeBackupExportInput {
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

export async function finalizeBackupExport(input: FinalizeBackupExportInput): Promise<BackupExportResult> {
  const { deps, options, files, attachmentsToPack, manifestPartial, startedAt, dataRoot, mode, parent, reporter } = input;
  const archiveId = randomUUID();
  const chainId = parent?.chainId ?? archiveId;
  const sequence = parent ? parent.sequence + 1 : 0;
  const manifest: BackupManifest = backupManifestSchema.parse({
    backupSchemaVersion: CURRENT_BACKUP_SCHEMA_VERSION,
    appVersion: getAppVersion(),
    createdAt: new Date().toISOString(),
    startedAt,
    sourceDataRoot: dataRoot,
    archiveId,
    kind: mode,
    chainId,
    sequence,
    ...(parent ? { parentArchiveId: parent.archiveId } : {}),
    tracks: manifestPartial,
  });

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
