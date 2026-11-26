import { ApiError } from '@wbfm/shared/errors';
import { idParamSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseParams } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** v5.5：subjectKey 版本链（只读；无 subjectKey 时返回单条） */
export const GET = defineRoute(({ params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  if (!services.memories.get(id)) throw ApiError.notFound('记忆', id);
  return jsonOk(services.memories.chain(id));
});
