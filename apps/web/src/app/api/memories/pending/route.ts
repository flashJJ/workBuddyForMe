import { memoryPendingQuerySchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseSearch } from '@/lib/server/validation';
import { requireAssistantId } from '../workspace/_shared';

export const dynamic = 'force-dynamic';

/** v5.5：对话级待确认候选（未验证规则 + T1 复核；只读，T2 不返回） */
export const GET = defineRoute(({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const query = parseSearch(memoryPendingQuerySchema, new URL(request.url));
  return jsonOk({
    rules: services.memories.pendingRules(query.conversationId, query.limit),
    reviews: services.memoryWorkspace.pendingReviewsForConversation(
      assistantId,
      query.conversationId,
      query.limit,
    ),
  });
});
