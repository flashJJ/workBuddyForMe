/**
 * v7.70 REL-06：从磁盘归档文件恢复。
 * 上传临时文件 → 流式解密（若加密）→ 流式解压并把附件写 staging → 完整解压通过后
 * 同盘 rename 到 attachments → DB 事务写元数据。峰值内存不再随附件总大小增长。
 */
import path from 'node:path';
import type { ServiceDeps } from '../../../services/base/deps';
import type { BackupRestoreResult } from '../../export-types';
import { openArchiveToFile } from '../../portability/archive-cipher';
import { restoreExtractedArchive, type BackupRestoreOptions } from '../restore-extracted';
import { extractArchiveFile } from './extract-archive-file';
import { createRestoreStagingDir, removeRestoreStagingDir } from './staging';

export async function restoreBackupFromFile(
  deps: ServiceDeps,
  archivePath: string,
  options: BackupRestoreOptions = {},
): Promise<BackupRestoreResult> {
  const stagingDir = createRestoreStagingDir();
  try {
    const opened = await openArchiveToFile(
      archivePath,
      options.password,
      path.join(stagingDir, 'plain'),
    );
    const extracted = await extractArchiveFile(opened.plainPath, {
      stagingDir: path.join(stagingDir, 'attachments'),
    });
    return await restoreExtractedArchive(
      deps,
      {
        manifest: extracted.manifest,
        files: extracted.files,
        attachmentSource: { mode: 'staged', entries: extracted.attachments },
      },
      options,
    );
  } finally {
    // 正常 rename 后 staging 内已无附件；失败时清理未完成文件，不污染 attachments。
    removeRestoreStagingDir(stagingDir);
  }
}
