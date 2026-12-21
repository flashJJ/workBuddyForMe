import { ApiError } from '@wbfm/shared/errors';
import { applyLifeBook, getLifeBook, resetLifeBook } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { lifeBookRequestSchema } from '../_schemas';

export const dynamic = 'force-dynamic';

function selfKeyFrom(request: Request): string | undefined {
  const value = new URL(request.url).searchParams.get('selfKey')?.trim();
  return value ? value.slice(0, 160) : undefined;
}

export const GET = defineRoute(({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  return jsonOk({ book: getLifeBook(deps, { selfKey: selfKeyFrom(request) }) });
});

export const POST = defineRoute(async ({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const input = parseBody(lifeBookRequestSchema, await readJsonBody(request));
  const result = applyLifeBook(deps, input.action, { selfKey: input.selfKey });
  if (!result.ok) throw ApiError.validation(`人生之书操作无效：${result.reason}`, { reason: result.reason });
  return jsonOk({ book: result.book });
});

export const DELETE = defineRoute(({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  return jsonOk({ book: resetLifeBook(deps, { selfKey: selfKeyFrom(request) }) });
});
