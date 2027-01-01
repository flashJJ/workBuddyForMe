import { z } from 'zod';
import { SESSION_EVENT_SCOPES } from '@wbfm/shared/constants';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseSearch } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

const querySchema = z.object({
  scope: z.enum(SESSION_EVENT_SCOPES),
  scopeId: z.string().min(1),
  /** 1=脱敏（默认）；0=保留结构但掩码疑似令牌 */
  redact: z.enum(['0', '1']).optional(),
});

/** v7.70：下载文件名仅保留安全字符，防止 scopeId 注入破坏 Content-Disposition */
function safeFileName(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, '_');
  return cleaned.length > 0 ? cleaned : 'wbfm-export.zip';
}

/** v2.9：导出会话/运行 ZIP（事件 + 业务投影 + manifest） */
export const GET = defineRoute(({ request, services }) => {
  const query = parseSearch(querySchema, new URL(request.url));
  const result = services.sessionExport.export({
    scope: query.scope,
    scopeId: query.scopeId,
    redact: query.redact !== '0',
  });
  return new Response(result.bytes as unknown as BodyInit, {
    headers: {
      'content-type': 'application/zip',
      'content-disposition': `attachment; filename="${safeFileName(result.fileName)}"`,
      'cache-control': 'no-store',
    },
  });
});
