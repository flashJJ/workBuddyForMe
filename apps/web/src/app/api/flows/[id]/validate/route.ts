import { idParamSchema } from '@wbfm/shared/schemas';
import { validateFlowGraph } from '@wbfm/core/flow';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/**
 * POST /api/flows/:id/validate：只校验不保存。
 * body: { graph }（缺省时校验工作流当前版本图）。
 * 返回 { ok, diagnostics }，诊断带 nodeId/edgeId 供画布定位。
 */
export const POST = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const body = await readJsonBody(request);
  return jsonOk(validateFlowGraph(services.db, id, body));
});
