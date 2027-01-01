import { getAgentRunDetail } from '@wbfm/core/agents';
import { idParamSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseParams } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** GET /api/agent/runs/:id：运行详情 + handoffs（角色泳道渲染数据源） */
export const GET = defineRoute(({ params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  return jsonOk(getAgentRunDetail(services.db, id));
});
