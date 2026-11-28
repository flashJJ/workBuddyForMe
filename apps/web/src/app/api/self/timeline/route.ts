import { buildSelfTimeline, resolveSelfKey } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseSearch } from '@/lib/server/validation';
import { selfTimelineQuerySchema } from '../_schemas';

export const dynamic = 'force-dynamic';

/** v5.10 时间线：档案 / 里程碑 / 纪念日 / 高重要度记忆，倒序分页 */
export const GET = defineRoute(({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const query = parseSearch(selfTimelineQuerySchema, new URL(request.url));
  return jsonOk(
    buildSelfTimeline(deps, { ...query, selfKey: query.selfKey ?? resolveSelfKey(deps) }),
  );
});
