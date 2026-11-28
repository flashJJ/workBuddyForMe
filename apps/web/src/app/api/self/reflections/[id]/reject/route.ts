import { ApiError } from '@wbfm/shared/errors';
import { rejectPendingReflection } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseParams } from '@/lib/server/validation';
import { selfIdParamSchema } from '../../../_schemas';

export const dynamic = 'force-dynamic';

/** 拒绝待确认叙事：不生效、不注入，保留历史行 */
export const POST = defineRoute<{ id: string }>(({ params, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const { id } = parseParams(selfIdParamSchema, params);
  const rejected = rejectPendingReflection(deps, id);
  if (!rejected) throw ApiError.conflict('只有待确认的叙事版本可以拒绝');
  return jsonOk({ rejected: true });
});
