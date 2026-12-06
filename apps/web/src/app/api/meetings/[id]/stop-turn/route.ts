import { idParamSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseParams } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** v6.19：停止当前完整发言轮次，但不结束会议。 */
export const POST = defineRoute(async ({ params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const result = await services.meetings.stopCurrentTurn(id);
  return jsonOk(result);
});
