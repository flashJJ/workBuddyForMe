/** @域 barrel 备份与恢复（v1.1 M2 域子路径化） */
export {
  exportBackup,
  exportBackupToFile,
  sanitizeSettings,
  BACKUP_MAX_ARCHIVE_BYTES,
  type BackupExportFileOptions,
  type BackupExportFileResult,
  type BackupExportOptions,
  type BackupExportResult,
} from './export/export';
export {
  restoreBackup,
  restoreBackupFromFile,
  precheckAndRestoreFromFile,
  precheckBackup,
  precheckBackupFromFile,
  type PrecheckAndRestoreResult,
  type BackupRestoreOptions,
  type BackupRestoreResult,
} from './restore/restore';
export { packEntries, packTarGz, type TarPayloadEntry } from './export/export-archive';
export {
  readBackupHistory,
  readRestoreChain,
} from './portability/chain/backup-registry';
export {
  chainInfoFromManifest,
  MAX_BACKUP_CHAIN_SEGMENTS,
} from './portability/chain/chain-info';
export {
  exportArtifactsBatch,
  ARTIFACT_BATCH_MAX_BYTES,
  ARTIFACT_BATCH_MAX_COUNT,
  type ArtifactBatchManifest,
  type ArtifactBatchResult,
} from './portability/export/export-artifacts';
export {
  getStorageUsage,
  resetStorageUsageCache,
  trashOrphanAttachments,
  type StorageBucket,
  type StorageUsage,
  type TrashOrphansResult,
} from './portability/storage-usage';
export {
  scanOrphanAttachments,
  type OrphanFileCandidate,
  type UnreferencedAttachment,
  type OrphanScanResult,
} from './portability/orphan-scan';
export {
  listTrash,
  restoreFromTrash,
  purgeTrash,
  type TrashEntry,
  type TrashListing,
  type TrashRestoreResult,
} from './portability/trash-store';
