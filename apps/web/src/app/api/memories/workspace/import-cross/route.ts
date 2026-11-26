import { workspaceCrossImportSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.4 T2：跨助手导入（只创建复核项，确认前不落盘） */
export const POST = defineRoute(async ({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const input = parseBody(workspaceCrossImportSchema, await readJsonBody(request));
  const review = services.memoryWorkspace.requestCrossImport(
    assistantId,
    input.sourceAssistantId,
    input.paths,
  );
  return jsonOk(review, 201);
});
