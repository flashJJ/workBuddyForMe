import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

/** v2.26 P2 记忆线上计数；v5.3 支持按 assistantId 附带工作区统计 */
export const GET = defineRoute(({ request, services }) => {
  const assistantId = new URL(request.url).searchParams.get('assistantId')?.trim();
  const base = services.memories.getStats();
  if (!assistantId) return jsonOk(base);
  return jsonOk({ ...base, ...services.memoryWorkspace.getStats(assistantId) });
});
