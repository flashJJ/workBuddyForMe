/**
 * v7.70 REL-06：从磁盘归档文件恢复。
 * 上传临时文件 → 流式解密（若加密）→ 流式解压并把附件写 staging → 完整解压通过后
 * 同盘 rename 到 attachments → DB 事务写元数据。峰值内存不再随附件总大小增长。
 */
import path from 'node:path';
import type { BackupPrecheck } from '@wbfm/shared/backup';
import { ApiError } from '@wbfm/shared/errors';
import type { ServiceDeps } from '../../../services/base/deps';
import type { BackupRestoreResult } from '../../export-types';
import { openArchiveToFile } from '../../portability/archive-cipher';
import { precheckExtractedArchive } from '../restore-precheck';
import { restoreExtractedArchive, type BackupRestoreOptions } from '../restore-extracted';
import { extractArchiveFile, type ExtractedArchiveFile } from './extract-archive-file';
import { createRestoreStagingDir, removeRestoreStagingDir } from './staging';

async function extractUploadedArchive(
  archivePath: string,
  password: string | undefined,
  stagingDir: string,
): Promise<ExtractedArchiveFile> {
  const opened = await openArchiveToFile(archivePath, password, path.join(stagingDir, 'plain'));
  return extractArchiveFile(opened.plainPath, { stagingDir: path.join(stagingDir, 'attachments') });
}

function stagedInput(extracted: ExtractedArchiveFile) {
  return {
    manifest: extracted.manifest,
    files: extracted.files,
    attachmentSource: { mode: 'staged' as const, entries: extracted.attachments },
  };
}

export async function restoreBackupFromFile(
  deps: ServiceDeps,
  archivePath: string,
  options: BackupRestoreOptions = {},
): Promise<BackupRestoreResult> {
  const stagingDir = createRestoreStagingDir();
  try {
    const extracted = await extractUploadedArchive(archivePath, options.password, stagingDir);
    return await restoreExtractedArchive(deps, stagedInput(extracted), options);
  } finally {
    // 正常 rename 后 staging 内已无附件；失败时清理未完成文件，不污染 attachments。
    removeRestoreStagingDir(stagingDir);
  }
}

export interface PrecheckAndRestoreResult {
  precheck: BackupPrecheck;
  result: BackupRestoreResult;
}

/**
 * v7.70 REL-06 收尾：一次解密/解压同时产出预检与恢复结果，避免恢复路由对同一归档
 * 重复执行 precheck + restore 两遍磁盘/解密/解压。版本不兼容时保持原路由错误语义。
 */
export async function precheckAndRestoreFromFile(
  deps: ServiceDeps,
  archivePath: string,
  options: BackupRestoreOptions = {},
): Promise<PrecheckAndRestoreResult> {
  const stagingDir = createRestoreStagingDir();
  try {
    const extracted = await extractUploadedArchive(archivePath, options.password, stagingDir);
    const precheck = await precheckExtractedArchive(extracted);
    if (!precheck.compatible) {
      throw new ApiError('VALIDATION_ERROR', `备份版本不兼容：${precheck.warnings[0] ?? '请升级应用后再恢复'}`, {
        precheck,
      });
    }
    const result = await restoreExtractedArchive(deps, stagedInput(extracted), options);
    return { precheck, result };
  } finally {
    removeRestoreStagingDir(stagingDir);
  }
}
