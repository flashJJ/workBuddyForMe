import { listSelfReflections } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseSearch } from '@/lib/server/validation';
import { selfLimitQuerySchema } from '../_schemas';

export const dynamic = 'force-dynamic';

/** 叙事版本历史（新→旧）；pending 表示待用户确认 */
export const GET = defineRoute(({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const query = parseSearch(selfLimitQuerySchema, new URL(request.url));
  return jsonOk({ reflections: listSelfReflections(deps, query) });
});
