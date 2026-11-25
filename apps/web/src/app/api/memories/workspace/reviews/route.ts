import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.3：待复核队列（T1 低置信与 T2 动作） */
export const GET = defineRoute(({ request, services }) => {
  const assistantId = requireAssistantId(request);
  return jsonOk(services.memoryWorkspace.listReviews(assistantId));
});
