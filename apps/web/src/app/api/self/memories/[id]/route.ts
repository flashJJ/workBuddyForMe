import { ApiError } from '@wbfm/shared/errors';
import { actOnSelfMemory, deleteSelfMemory } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';
import { selfIdParamSchema, selfMemoryActionSchema } from '../../_schemas';

export const dynamic = 'force-dynamic';

export const PATCH = defineRoute<{ id: string }>(async ({ request, params, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const { id } = parseParams(selfIdParamSchema, params);
  const input = parseBody(selfMemoryActionSchema, await readJsonBody(request));
  const memory = actOnSelfMemory(deps, id, input.action, { selfKey: input.selfKey });
  if (!memory) throw ApiError.notFound('自我记忆', id);
  return jsonOk({ memory });
});

export const DELETE = defineRoute<{ id: string }>(({ params, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const { id } = parseParams(selfIdParamSchema, params);
  if (!deleteSelfMemory(deps, id)) throw ApiError.notFound('自我记忆', id);
  return jsonOk({ deleted: true });
});
