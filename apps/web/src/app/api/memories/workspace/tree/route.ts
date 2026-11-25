import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.3：工作区目录树 */
export const GET = defineRoute(({ request, services }) =>
  jsonOk(services.memoryWorkspace.tree(requireAssistantId(request))),
);
