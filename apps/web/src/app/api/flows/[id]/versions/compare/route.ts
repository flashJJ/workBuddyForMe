import { flowVersionCompareQuerySchema, idParamSchema } from '@wbfm/shared/schemas';
import { compareFlowVersions } from '@wbfm/core/flow';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseParams, parseSearch } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** GET /api/flows/:id/versions/compare?from=1&to=2：只读版本差异摘要 */
export const GET = defineRoute(({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const query = parseSearch(flowVersionCompareQuerySchema, new URL(request.url));
  return jsonOk(compareFlowVersions(services.db, id, query.from, query.to));
});
