import { ApiError } from '@wbfm/shared/errors';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.3：工作区页面版本历史 */
export const GET = defineRoute(({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const url = new URL(request.url);
  const path = url.searchParams.get('path')?.trim();
  if (!path) throw ApiError.validation('缺少 path');
  const parsed = Number(url.searchParams.get('limit') ?? 20);
  const limit = Number.isFinite(parsed) ? Math.trunc(parsed) : 20;
  return jsonOk(services.memoryWorkspace.history(assistantId, path, limit));
});
