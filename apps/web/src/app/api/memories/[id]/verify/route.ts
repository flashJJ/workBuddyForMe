import { ApiError } from '@wbfm/shared/errors';
import { idParamSchema, memoryVerifySchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** v5.4：规则确认/反驳（只有 rule 类型支持；写审计） */
export const POST = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const input = parseBody(memoryVerifySchema, await readJsonBody(request));
  const memory = services.memories.verify(id, input.status);
  if (!memory) throw ApiError.notFound('记忆', id);
  return jsonOk(memory);
});
