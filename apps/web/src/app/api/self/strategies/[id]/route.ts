import { ApiError } from '@wbfm/shared/errors';
import { updateSelfStrategy } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';
import { selfIdParamSchema, selfStrategyPatchSchema } from '../../_schemas';

export const dynamic = 'force-dynamic';

/** 用户编辑策略：改文案（自动锁定）/解锁/退役/恢复；置信度不在这里改 */
export const PATCH = defineRoute<{ id: string }>(async ({ request, params, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const { id } = parseParams(selfIdParamSchema, params);
  const input = parseBody(selfStrategyPatchSchema, await readJsonBody(request));
  const strategy = updateSelfStrategy(
    deps,
    id,
    { statement: input.statement, locked: input.locked, status: input.status },
    { selfKey: input.selfKey },
  );
  if (!strategy) throw ApiError.notFound('自我策略', id);
  return jsonOk({ strategy });
});
