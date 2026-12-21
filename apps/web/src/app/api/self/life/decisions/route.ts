import { getDecisionLog, recordLifeOutcome } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { lifeDecisionRecordSchema } from '../_schemas';

export const dynamic = 'force-dynamic';

const MAX_LIMIT = 60;

function selfKeyFrom(request: Request): string | undefined {
  const value = new URL(request.url).searchParams.get('selfKey')?.trim();
  return value ? value.slice(0, 160) : undefined;
}

function limitFrom(request: Request): number {
  const raw = Number(new URL(request.url).searchParams.get('limit'));
  if (!Number.isFinite(raw) || raw <= 0) return MAX_LIMIT;
  return Math.min(MAX_LIMIT, Math.floor(raw));
}

export const GET = defineRoute(({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const log = getDecisionLog(deps, { selfKey: selfKeyFrom(request) });
  return jsonOk({ log: { ...log, entries: log.entries.slice(-limitFrom(request)) } });
});

export const POST = defineRoute(async ({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const input = parseBody(lifeDecisionRecordSchema, await readJsonBody(request));
  return jsonOk(recordLifeOutcome(deps, input));
});
