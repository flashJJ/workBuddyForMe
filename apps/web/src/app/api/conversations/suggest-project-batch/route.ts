import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

/** v7.47：未分组工作会话批量 AI 归类只读建议（不落库、不自动写归属、无批量写入） */
export const POST = defineRoute(async ({ request, services }) => {
  const result = await services.projectSuggestions.suggestForUngroupedConversations({
    signal: request.signal,
  });
  return jsonOk(result);
});
