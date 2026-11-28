import { addSelfDesire, listSelfDesires } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseSearch, readJsonBody } from '@/lib/server/validation';
import { selfDesireCreateSchema, selfDesireQuerySchema } from '../_schemas';

export const dynamic = 'force-dynamic';

export const GET = defineRoute(({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const query = parseSearch(selfDesireQuerySchema, new URL(request.url));
  const desires = listSelfDesires(deps, query);
  return jsonOk({ desires });
});

export const POST = defineRoute(async ({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const input = parseBody(selfDesireCreateSchema, await readJsonBody(request));
  const desire = addSelfDesire(deps, input);
  return jsonOk({ desire }, 201);
});
