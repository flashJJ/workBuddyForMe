import { ApiError } from '@wbfm/shared/errors';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { requireAssistantId } from '../_shared';

export const dynamic = 'force-dynamic';

/** v5.3：工作区关键词搜索 */
export const GET = defineRoute(({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const url = new URL(request.url);
  const query = url.searchParams.get('q')?.trim();
  if (!query) throw ApiError.validation('缺少 q');
  const parsed = Number(url.searchParams.get('limit') ?? 8);
  const limit = Number.isFinite(parsed) ? Math.trunc(parsed) : 8;
  return jsonOk(services.memoryWorkspace.search(assistantId, query, limit));
});
