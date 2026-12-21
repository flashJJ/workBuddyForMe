import { getCharacterBible, resetCharacterBible, updateCharacterBible } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { lifeBiblePatchSchema } from '../_schemas';

export const dynamic = 'force-dynamic';

function selfKeyFrom(request: Request): string | undefined {
  const value = new URL(request.url).searchParams.get('selfKey')?.trim();
  return value ? value.slice(0, 160) : undefined;
}

export const GET = defineRoute(({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  return jsonOk(getCharacterBible(deps, { selfKey: selfKeyFrom(request) }));
});

export const PUT = defineRoute(async ({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const input = parseBody(lifeBiblePatchSchema, await readJsonBody(request));
  const { selfKey, ...patch } = input;
  return jsonOk(updateCharacterBible(deps, patch, { selfKey }));
});

export const DELETE = defineRoute(({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  return jsonOk(resetCharacterBible(deps, { selfKey: selfKeyFrom(request) }));
});
