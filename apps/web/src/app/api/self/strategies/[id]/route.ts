import { ApiError } from '@wbfm/shared/errors';
import { retireSelfStrategy } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';
import { selfIdParamSchema, selfStrategyPatchSchema } from '../../_schemas';

export const dynamic = 'force-dynamic';

/** 用户手动退役一条策略（不改写置信度） */
export const PATCH = defineRoute<{ id: string }>(async ({ request, params, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const { id } = parseParams(selfIdParamSchema, params);
  const input = parseBody(selfStrategyPatchSchema, await readJsonBody(request));
  const strategy = retireSelfStrategy(deps, id, { selfKey: input.selfKey });
  if (!strategy) throw ApiError.notFound('自我策略', id);
  return jsonOk({ strategy });
});
