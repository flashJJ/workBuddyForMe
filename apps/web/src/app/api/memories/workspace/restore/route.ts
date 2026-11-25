import { workspaceRestoreSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.3：把工作区页面恢复到指定历史版本（生成新版本） */
export const POST = defineRoute(async ({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const input = parseBody(workspaceRestoreSchema, await readJsonBody(request));
  return jsonOk(
    services.memoryWorkspace.restore(assistantId, input.path, input.version, 'user'),
  );
});
