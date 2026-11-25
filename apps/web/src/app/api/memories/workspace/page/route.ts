import { ApiError } from '@wbfm/shared/errors';
import { workspaceWriteSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.3：读取工作区页面 */
export const GET = defineRoute(({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const path = new URL(request.url).searchParams.get('path')?.trim();
  if (!path) throw ApiError.validation('缺少 path');
  const node = services.memoryWorkspace.read(assistantId, path);
  if (!node) throw new ApiError('WORKSPACE_NOT_FOUND', `工作区页面不存在：${path}`);
  return jsonOk(node);
});

/** v5.3：用户编辑工作区页面（用户本人 T0，可信但写审计） */
export const PUT = defineRoute(async ({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const input = parseBody(workspaceWriteSchema, await readJsonBody(request));
  const node = services.memoryWorkspace.write({
    assistantId,
    path: input.path,
    content: input.content,
    expectedVersion: input.expectedVersion,
    actor: 'user',
  });
  return jsonOk(node);
});
