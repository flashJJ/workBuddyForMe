/**
 * 备份恢复入口（v7.70 REL-06 起主流程拆到 restore-extracted，内存/文件流共用）：
 * - restoreBackup(Buffer)：兼容旧调用方与现有测试；
 * - restoreBackupFromFile(path)：上传落盘后的流式恢复（解密 → 解压到 staging → rename → DB 事务）。
 */
import type { ServiceDeps } from '../../services/base/deps';
import type { BackupRestoreResult } from '../export-types';
import { extractArchiveFull } from './restore-archive';
import {
  restoreExtractedArchive,
  type BackupRestoreOptions,
} from './restore-extracted';

export type { BackupRestoreOptions } from './restore-extracted';
export type { BackupRestoreResult } from '../export-types';
export {
  restoreBackupFromFile,
  precheckAndRestoreFromFile,
  type PrecheckAndRestoreResult,
} from './stream/restore-from-file';
export { precheckBackup, precheckBackupFromFile } from './restore-precheck';

/** 内存归档入口：兼容既有调用方/测试；大归档请走 restoreBackupFromFile */
export async function restoreBackup(
  deps: ServiceDeps,
  archiveBuffer: Buffer,
  options: BackupRestoreOptions = {},
): Promise<BackupRestoreResult> {
  const { manifest, files, binaries } = await extractArchiveFull(archiveBuffer, options.password);
  return restoreExtractedArchive(
    deps,
    { manifest, files, attachmentSource: { mode: 'memory', binaries } },
    options,
  );
}
