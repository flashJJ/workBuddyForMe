import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.3：工作区变更审计（供活动列表与一键撤销） */
export const GET = defineRoute(({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const raw = new URL(request.url).searchParams.get('limit');
  const limit = raw ? Number.parseInt(raw, 10) : 50;
  return jsonOk(services.memoryWorkspace.listEvents(assistantId, Number.isFinite(limit) ? limit : 50));
});
