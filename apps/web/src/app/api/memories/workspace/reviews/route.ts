import { workspaceT2ChangeSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.3：待复核队列（T1 低置信与 T2 动作） */
export const GET = defineRoute(({ request, services }) => {
  const assistantId = requireAssistantId(request);
  return jsonOk(services.memoryWorkspace.listReviews(assistantId));
});

/** v5.5 T2：硬约束/固定项只创建复核项，确认前不落盘 */
export const POST = defineRoute(async ({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const input = parseBody(workspaceT2ChangeSchema, await readJsonBody(request));
  const review =
    input.kind === 'constraint'
      ? services.memoryWorkspace.requestConstraintChange({
          assistantId,
          content: input.content,
          subjectKey: input.subjectKey,
          reason: input.reason,
        })
      : services.memoryWorkspace.requestPinnedChange({
          assistantId,
          memoryId: input.memoryId,
          pinned: input.pinned,
          reason: input.reason,
        });
  return jsonOk(review, 201);
});
