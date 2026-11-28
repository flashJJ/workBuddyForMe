import { listSelfStrategies } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseSearch } from '@/lib/server/validation';
import { selfStrategyQuerySchema } from '../_schemas';

export const dynamic = 'force-dynamic';

/** 自学习策略列表（默认按置信度倒序，最多 12 条 active） */
export const GET = defineRoute(({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const query = parseSearch(selfStrategyQuerySchema, new URL(request.url));
  return jsonOk({ strategies: listSelfStrategies(deps, query) });
});
