import fs from 'node:fs';
import path from 'node:path';
import {
  createAttachmentRefRepository,
  createAttachmentRepository,
  type DatabaseInstance,
} from '@wbfm/database';
import { ApiError } from '@wbfm/shared/errors';

export interface AttachmentFileEntry {
  /** 归档内条目名：attachments/<storagePath> */
  name: string;
  absolutePath: string;
  size: number;
}

interface AttachmentsTrackPayload {
  files: Record<string, string>;
  binaries: Array<{ name: string; data: Buffer }>;
  /** v7.70 REL-06：可流式读取的附件文件列表（不读正文） */
  fileEntries: AttachmentFileEntry[];
  /** 归档内实际存在的附件文件数 */
  entryCount: number;
  /** 附件行总数（进度分母，含文件缺失的行） */
  totalCount: number;
  totalBytes: number;
  /** v2.33：refs.json 引用条数 */
  refCount: number;
}

/**
 * v2.33：attachments 轨序列化（元数据 + refs.json + 已存在文件）。
 * v2.34：可选 since——增量只带该时间之后新建的附件行及其二进制与引用。
 * 引用文件为可选负载：旧归档缺 refs.json 时恢复端按启动回填补齐。
 */
export function serializeAttachmentsTrack(
  db: DatabaseInstance,
  dataRoot: string,
  since?: string,
  options: { readBinaries?: boolean } = {},
): AttachmentsTrackPayload {
  const rows = createAttachmentRepository(db)
    .list()
    .filter((row) => !since || row.created_at > since);
  const keptIds = new Set(rows.map((row) => row.id));
  const refs = createAttachmentRefRepository(db)
    .list()
    .filter((ref) => keptIds.has(ref.attachmentId));
  const attDir = path.join(dataRoot, 'attachments');
  const files: Record<string, string> = {};
  const binaries: Array<{ name: string; data: Buffer }> = [];
  const fileEntries: AttachmentFileEntry[] = [];
  const serialized = [];
  let totalBytes = 0;

  for (const row of rows) {
    const safePath =
      Boolean(row.storage_path) &&
      row.storage_path === path.basename(row.storage_path) &&
      /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(row.storage_path) &&
      !row.storage_path.includes('..');
    if (!safePath) throw new Error(`附件存储路径非法：${row.id}`);
    serialized.push({
      id: row.id,
      filename: row.filename,
      mimeType: row.mime_type,
      byteSize: row.byte_size,
      storagePath: row.storage_path,
      contentHash: row.content_hash,
      createdAt: row.created_at,
    });
    const filePath = path.join(attDir, row.storage_path);
    if (fs.existsSync(filePath)) {
      const size = fs.statSync(filePath).size;
      const name = `attachments/${row.storage_path}`;
      fileEntries.push({ name, absolutePath: filePath, size });
      totalBytes += size;
      // REL-06：流式导出只收集路径与大小，附件正文由 tar-stream 从磁盘边读边写
      if (options.readBinaries !== false) {
        binaries.push({ name, data: fs.readFileSync(filePath) });
      }
    }
  }

  files['attachments.json'] = JSON.stringify(serialized, null, 2);
  files['refs.json'] = JSON.stringify(refs, null, 2);

  return {
    files,
    binaries,
    fileEntries,
    entryCount: fileEntries.length,
    totalCount: rows.length,
    totalBytes,
    refCount: refs.length,
  };
}

/**
 * v7.70 REL-06：读取附件二进制前按文件大小做前置预算，避免先把数百 MB
 * 读入内存、打包后才用 500MB 上限拒绝。超过预算应分轨/分批导出。
 */
export function assertAttachmentExportBudget(
  db: DatabaseInstance,
  dataRoot: string,
  since: string | undefined,
  limitBytes: number,
): void {
  const rows = createAttachmentRepository(db)
    .list()
    .filter((row) => !since || row.created_at > since);
  const attDir = path.join(dataRoot, 'attachments');
  let total = 0;
  for (const row of rows) {
    const safePath =
      Boolean(row.storage_path) &&
      row.storage_path === path.basename(row.storage_path) &&
      /^[A-Za-z0-9][A-Za-z0-9._-]*$/.test(row.storage_path) &&
      !row.storage_path.includes('..');
    if (!safePath) continue; // 由 serializeAttachmentsTrack 统一拒绝，避免前置检查泄露路径
    try {
      total += fs.statSync(path.join(attDir, row.storage_path)).size;
    } catch {
      continue; // 行存在但文件缺失：不计入体积，导出会跳过
    }
    if (total > limitBytes) {
      throw ApiError.validation(
        `附件总量约 ${Math.round(total / 1024 / 1024)}MB，超过单次导出安全预算 ${Math.round(limitBytes / 1024 / 1024)}MB；请分批/分轨导出`,
      );
    }
  }
}
