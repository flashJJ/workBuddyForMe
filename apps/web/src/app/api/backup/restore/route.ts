import { ApiError } from '@wbfm/shared/errors';
import {
  backupExportRequestSchema,
  backupPasswordSchema,
  type BackupTrack,
} from '@wbfm/shared/backup';
import {
  BACKUP_MAX_ARCHIVE_BYTES,
  precheckBackupFromFile,
  restoreBackupFromFile,
} from '@wbfm/core/backup';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { readUploadFormToFile } from '@/lib/server/multipart';

export const dynamic = 'force-dynamic';

/** v2.32：可选 tracks 字段（JSON 数组字符串）——前端两步恢复时携带勾选轨道 */
function parseTracks(raw: string | undefined): BackupTrack[] | undefined {
  if (!raw) return undefined;
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    throw ApiError.validation('恢复轨道参数不是合法 JSON');
  }
  const result = backupExportRequestSchema.safeParse({ tracks: parsed });
  if (!result.success) throw ApiError.validation('恢复轨道参数不合法');
  return result.data.tracks;
}

/** v2.33：加密归档口令（空值视为未提供） */
function parsePassword(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const result = backupPasswordSchema.safeParse(raw);
  if (!result.success) throw ApiError.validation('归档密码需为 8–128 个字符');
  return result.data;
}

/**
 * POST /api/backup/restore — 上传 tar.gz 归档，precheck + restore，返回导入统计。
 * v7.70 REL-06：上传流式写临时文件；解密/解压/附件 staging 均在磁盘上完成，
 * 完整解压通过校验后才把附件提升到 attachments，再提交 DB 元数据事务。
 */
export const POST = defineRoute(async ({ request, services }) => {
  const upload = await readUploadFormToFile(request, BACKUP_MAX_ARCHIVE_BYTES, {
    tempPrefix: 'wbfm-restore-upload-',
  });
  try {
    const tracks = parseTracks(upload.fields.tracks);
    const password = parsePassword(upload.fields.password);
    const archivePath = upload.file.filePath;

    // 先 precheck：版本兼容 + 统计条目 + 脱敏警告
    const precheck = await precheckBackupFromFile(archivePath, { password });
    if (!precheck.compatible) {
      throw new ApiError('VALIDATION_ERROR', `备份版本不兼容：${precheck.warnings[0] ?? '请升级应用后再恢复'}`, {
        precheck,
      });
    }

    // 正式恢复
    const deps = { db: services.db, cipher: services.cipher };
    const result = await restoreBackupFromFile(deps, archivePath, {
      ...(tracks ? { tracks } : {}),
      password,
    });

    // 统一 {success,data} 信封（客户端 request() 依赖 payload.success 判定成败，
    // 裸返回会导致恢复实际成功但前端误报「请求失败」）
    return jsonOk({ precheck, result });
  } finally {
    upload.cleanup();
  }
});
