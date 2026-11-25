import { ApiError } from '@wbfm/shared/errors';
import { idParamSchema, workspaceReviewResolveSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';
import { requireAssistantId } from '../../_shared';

export const dynamic = 'force-dynamic';

/** v5.3：用户审批复核项（通过即应用负载，拒绝即丢弃，均写审计） */
export const POST = defineRoute(async ({ request, params, services }) => {
  const assistantId = requireAssistantId(request);
  const { id } = parseParams(idParamSchema, params);
  const { status } = parseBody(workspaceReviewResolveSchema, await readJsonBody(request));
  const owned = services.memoryWorkspace.listReviews(assistantId).some((item) => item.id === id);
  if (!owned) throw new ApiError('WORKSPACE_NOT_FOUND', `复核项不存在：${id}`);
  const review =
    status === 'approved'
      ? await services.memoryWorkspace.approveReview(id)
      : await services.memoryWorkspace.rejectReview(id);
  return jsonOk(review);
});
