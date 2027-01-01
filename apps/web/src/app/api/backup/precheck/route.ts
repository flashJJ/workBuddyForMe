import { backupPasswordSchema } from '@wbfm/shared/backup';
import { ApiError } from '@wbfm/shared/errors';
import { BACKUP_MAX_ARCHIVE_BYTES, precheckBackupFromFile } from '@wbfm/core/backup';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { readUploadFormToFile } from '@/lib/server/multipart';

export const dynamic = 'force-dynamic';

/** v2.33：归档密码由 multipart 文本字段传输；空值视为未提供 */
function parsePassword(raw: string | undefined): string | undefined {
  if (!raw) return undefined;
  const result = backupPasswordSchema.safeParse(raw);
  if (!result.success) throw ApiError.validation('归档密码需为 8–128 个字符');
  return result.data;
}

/**
 * POST /api/backup/precheck — v2.32：只读预检。
 * v7.70 REL-06：上传流式写临时文件，归档边解密/解压边校验，附件正文只计数不落盘、不驻留内存。
 * v2.33：加密归档需附带 password 字段。
 */
export const POST = defineRoute(async ({ request }) => {
  const upload = await readUploadFormToFile(request, BACKUP_MAX_ARCHIVE_BYTES, {
    tempPrefix: 'wbfm-precheck-upload-',
  });
  try {
    const password = parsePassword(upload.fields.password);
    const precheck = await precheckBackupFromFile(upload.file.filePath, { password });
    return jsonOk(precheck);
  } finally {
    upload.cleanup();
  }
});
