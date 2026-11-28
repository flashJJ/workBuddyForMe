import { createSelfDate, listSelfDateViews } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseSearch, readJsonBody } from '@/lib/server/validation';
import { selfDateCreateSchema, selfDateQuerySchema } from '../_schemas';

export const dynamic = 'force-dynamic';

/** v5.10 面板「她记得的日子」：含停用，按距离下一次发生的天数升序 */
export const GET = defineRoute(({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const query = parseSearch(selfDateQuerySchema, new URL(request.url));
  return jsonOk({ dates: listSelfDateViews(deps, query) });
});

export const POST = defineRoute(async ({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const input = parseBody(selfDateCreateSchema, await readJsonBody(request));
  const date = createSelfDate(deps, input, { selfKey: input.selfKey });
  return jsonOk({ date }, 201);
});
