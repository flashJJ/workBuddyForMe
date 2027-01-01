import type {
  BackupArchiveKind,
  BackupChainInfo,
  BackupExportReport,
  BackupManifest,
  BackupProgressEvent,
  BackupTrack,
  BackupVerification,
} from '@wbfm/shared/backup';

/** 归档最大 500MB（保护用户磁盘，超限在导出前就拒绝） */
export const BACKUP_MAX_ARCHIVE_BYTES = 500 * 1024 * 1024;
/** v7.70 REL-06：附件负载前置预算（小于归档上限，避免先读入内存再拒绝） */
export const BACKUP_ATTACHMENT_PREFLIGHT_LIMIT_BYTES = 300 * 1024 * 1024;

export interface BackupExportOptions {
  tracks: BackupTrack[];
  /** v2.33：可选口令；提供后输出 WBFM-ENC1 加密容器（内层仍是 tar.gz） */
  password?: string;
  /** v2.34：导出模式；incremental 需要本地存在同链基线 */
  mode?: BackupArchiveKind;
  /** 归档落盘路径（不传则返回 Buffer） */
  outputPath?: string;
  /** 外部进度回调（不传则静默） */
  onProgress?: (ev: BackupProgressEvent) => void;
}

export interface BackupExportResult {
  archive: Buffer;
  manifest: BackupManifest;
  /** 归档字节数（加密时为容器字节） */
  size: number;
  /** v2.33：本次导出是否加密 */
  encrypted: boolean;
  /** v2.33：逐轨条目/字节/耗时与总字节（只读展示，不影响归档结构） */
  report: BackupExportReport;
  /** v2.34：归档链信息（全量 sequence=0，增量继承父链） */
  chain: BackupChainInfo;
}

/** v7.70 REL-06：流式导出（tar.gz 直写临时文件，可选流式加密）的结果；不持有归档 Buffer */
export interface BackupExportFileResult extends Omit<BackupExportResult, 'archive'> {
  filePath: string;
}

/** v2.22：恢复计数字段（导入/跳过按轨统计；类型放共享模块避免主流程超行数） */
export type BackupCountKey = 'conversations' | 'messages' | 'branches' | 'branchEvents' | 'knowledgeBases' | 'documents' | 'chunks' | 'settings' | 'attachments' | 'attachmentRefs' | 'skills' | 'tasks' | 'emotion' | 'events' | 'cards' | 'agentRuns' | 'agentHandoffs' | 'self';
export type BackupCounts = Record<BackupCountKey, number>;
export const emptyCounts = (): BackupCounts => ({ conversations: 0, messages: 0, branches: 0, branchEvents: 0, knowledgeBases: 0, documents: 0, chunks: 0, settings: 0, attachments: 0, attachmentRefs: 0, skills: 0, tasks: 0, emotion: 0, events: 0, cards: 0, agentRuns: 0, agentHandoffs: 0, self: 0 });

export interface BackupRestoreResult {
  manifest: BackupManifest;
  imported: BackupCounts;
  skipped: BackupCounts;
  /** 非致命提醒（如 VRM 模型文件需重新导入） */
  warnings: string[];
  /** v2.33：声明 vs 实际写入/跳过 + 附件/引用缺失（只读核对） */
  verification: BackupVerification;
  /** v2.34：本段归档的链信息（v8 旧归档按单段全量补齐） */
  chain: BackupChainInfo;
}
