import { ApiError } from '@wbfm/shared/errors';
import { setSelfDesireStatus } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';
import { selfDesirePatchSchema, selfIdParamSchema } from '../../_schemas';

export const dynamic = 'force-dynamic';

/** 心愿状态流转：开启 / 进行中 / 满足 / 放弃；可同时调整强度 */
export const PATCH = defineRoute<{ id: string }>(async ({ request, params, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const { id } = parseParams(selfIdParamSchema, params);
  const input = parseBody(selfDesirePatchSchema, await readJsonBody(request));
  const desire = setSelfDesireStatus(deps, id, input.status, {
    selfKey: input.selfKey,
    intensity: input.intensity,
  });
  if (!desire) throw ApiError.notFound('心愿', id);
  return jsonOk({ desire });
});
