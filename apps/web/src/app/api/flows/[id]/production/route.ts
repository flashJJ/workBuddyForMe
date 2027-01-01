import { flowProductionSchema, idParamSchema } from '@wbfm/shared/schemas';
import { setFlowProductionVersion } from '@wbfm/core/flow';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/**
 * POST /api/flows/:id/production：把指定历史版本设为生产版本。
 * 只改 published_version，不改变 current_version（编辑器草稿保持原样）。
 */
export const POST = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const { version } = parseBody(flowProductionSchema, await readJsonBody(request));
  const updated = setFlowProductionVersion(services.db, id, version);
  return jsonOk(updated);
});
