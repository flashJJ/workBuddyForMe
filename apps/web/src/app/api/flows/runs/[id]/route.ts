import { idParamSchema } from '@wbfm/shared/schemas';
import { getFlowRunDetail } from '@wbfm/core/flow';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseParams } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** GET /api/flows/runs/:id：运行详情 + 逐节点执行记录 + v5.0 版本差异检查 */
export const GET = defineRoute(({ params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  return jsonOk(
    getFlowRunDetail(services.db, id, {
      workflows: services.workflows,
      isActive: (runId) => services.flowRunner.isActive(runId),
    }),
  );
});
