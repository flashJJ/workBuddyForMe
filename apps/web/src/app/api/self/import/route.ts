import { ApiError } from '@wbfm/shared/errors';
import { SELF_IMPORT_MAX_BYTES } from '@wbfm/shared/constants';
import { applySelfImport, validateSelfImport } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

const REASON_MESSAGES = {
  format: '导入文件格式不正确（缺少 wbfm-self-export 标识）',
  version: '导入文件版本不受支持',
  selfKey: '导入文件缺少 selfKey',
  too_large: '导入文件超过 2MB 上限',
} as const;

/**
 * v5.9 导入自我：接受本应用导出的 JSON 快照。
 * 逐条裁剪脏数据，不因单条非法拒绝整份文件；重复导入幂等。
 */
export const POST = defineRoute(async ({ request, services }) => {
  const raw = await request.text();
  const bytes = new TextEncoder().encode(raw).length;
  let parsed: unknown = null;
  if (raw) {
    try {
      parsed = JSON.parse(raw) as unknown;
    } catch {
      throw ApiError.validation('请求体不是合法的 JSON', { reason: 'format' });
    }
  }
  const result = validateSelfImport(parsed, { bytes, maxBytes: SELF_IMPORT_MAX_BYTES });
  if (!result.ok) {
    throw ApiError.validation(REASON_MESSAGES[result.reason], { reason: result.reason });
  }
  const deps = { db: services.db, cipher: services.cipher };
  return jsonOk({ result: applySelfImport(deps, result.envelope) });
});
