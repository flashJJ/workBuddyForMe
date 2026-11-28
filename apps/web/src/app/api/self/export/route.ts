import { exportSelfSnapshot, selfSnapshotToMarkdown } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseSearch } from '@/lib/server/validation';
import { selfExportQuerySchema } from '../_schemas';

export const dynamic = 'force-dynamic';

function stamp(date: Date): string {
  const pad = (value: number) => String(value).padStart(2, '0');
  return (
    `${date.getFullYear()}${pad(date.getMonth() + 1)}${pad(date.getDate())}` +
    `-${pad(date.getHours())}${pad(date.getMinutes())}`
  );
}

/**
 * 导出自我数据：`format=json`（默认）为契约第 7 节快照，`format=md` 为「她的一页」。
 * 不含聊天原文、密钥与设置全文；返回附件流。
 */
export const GET = defineRoute(({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const query = parseSearch(selfExportQuerySchema, new URL(request.url));
  const now = new Date();
  const snapshot = exportSelfSnapshot(deps, { selfKey: query.selfKey, now });
  const markdown = query.format === 'md';
  const body = markdown ? selfSnapshotToMarkdown(snapshot) : JSON.stringify(snapshot, null, 2);
  const filename = `wbfm-self-${stamp(now)}.${markdown ? 'md' : 'json'}`;
  return new Response(body, {
    status: 200,
    headers: {
      'content-type': markdown ? 'text/markdown; charset=utf-8' : 'application/json; charset=utf-8',
      'content-disposition': `attachment; filename="${filename}"`,
      'cache-control': 'no-store',
    },
  });
});
