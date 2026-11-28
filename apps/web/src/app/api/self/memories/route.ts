import { listSelfMemories } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseSearch } from '@/lib/server/validation';
import { selfMemoryQuerySchema } from '../_schemas';

export const dynamic = 'force-dynamic';

/** 自传体记忆列表：支持 status / kind 过滤，返回过滤后的总量 */
export const GET = defineRoute(({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const query = parseSearch(selfMemoryQuerySchema, new URL(request.url));
  return jsonOk(listSelfMemories(deps, query));
});
