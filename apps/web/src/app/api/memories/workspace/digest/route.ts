import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.3：每日摘要（按助手 + 按天从事件与复核聚合，不新增表） */
export const GET = defineRoute(({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const since =
    new URL(request.url).searchParams.get('since')?.trim() ||
    new Date(Date.now() - 86_400_000).toISOString();
  return jsonOk(services.memoryWorkspace.getDigest(assistantId, since));
});
