import { memoryChangesQuerySchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseSearch } from '@/lib/server/validation';
import { requireAssistantId } from '../workspace/_shared';

export const dynamic = 'force-dynamic';

/** v5.5：记忆与工作区变更追溯（只读，按助手隔离） */
export const GET = defineRoute(({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const query = parseSearch(memoryChangesQuerySchema, new URL(request.url));
  return jsonOk(services.memories.changes(assistantId, query));
});
