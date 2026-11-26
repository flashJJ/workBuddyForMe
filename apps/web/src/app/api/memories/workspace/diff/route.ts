import { workspaceDiffQuerySchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseSearch } from '@/lib/server/validation';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.4：单页两版本逐行 diff（后端计算，前端只渲染） */
export const GET = defineRoute(({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const query = parseSearch(workspaceDiffQuerySchema, new URL(request.url));
  return jsonOk(
    services.memoryWorkspace.diff(assistantId, query.path, query.from, query.to),
  );
});
