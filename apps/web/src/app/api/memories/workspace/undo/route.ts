import { workspaceUndoSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.3：一键撤销一次工作区变更（撤销本身也写审计） */
export const POST = defineRoute(async ({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const { eventId } = parseBody(workspaceUndoSchema, await readJsonBody(request));
  return jsonOk(services.memoryWorkspace.undo(assistantId, eventId, 'user'));
});
