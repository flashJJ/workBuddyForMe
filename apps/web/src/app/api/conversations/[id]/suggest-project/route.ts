import { idParamSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseParams } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** v7.43：未分组工作会话的 AI 归类只读建议（不落库、不自动写归属） */
export const POST = defineRoute(async ({ params, request, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const suggestion = await services.projectSuggestions.suggestForConversation(id, {
    signal: request.signal,
  });
  return jsonOk({ suggestion });
});
