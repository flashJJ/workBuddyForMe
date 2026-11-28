import { ApiError } from '@wbfm/shared/errors';
import { deleteSelfDate, updateSelfDate } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';
import { selfDatePatchSchema, selfIdParamSchema } from '../../_schemas';

export const dynamic = 'force-dynamic';

export const PATCH = defineRoute<{ id: string }>(async ({ request, params, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const { id } = parseParams(selfIdParamSchema, params);
  const input = parseBody(selfDatePatchSchema, await readJsonBody(request));
  const date = updateSelfDate(deps, id, input, { selfKey: input.selfKey });
  if (!date) throw ApiError.notFound('纪念日', id);
  return jsonOk({ date });
});

export const DELETE = defineRoute<{ id: string }>(({ params, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const { id } = parseParams(selfIdParamSchema, params);
  if (!deleteSelfDate(deps, id)) throw ApiError.notFound('纪念日', id);
  return jsonOk({ deleted: true });
});
