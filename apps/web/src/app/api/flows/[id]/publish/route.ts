import { flowPublishSchema, idParamSchema } from '@wbfm/shared/schemas';
import { publishFlowVersion } from '@wbfm/core/flow';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/**
 * POST /api/flows/:id/publish：发布指定版本（缺省=当前保存版本），发布即设为生产。
 * v0.9：该流程若已有对外端点，置策略待重确认标记——新版本图可能含新的危险节点，
 * 用户重新在端点设置确认策略前，公开调用返回 409 policy_revalidation_required。
 */
export const POST = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const input = parseBody(flowPublishSchema, await readJsonBody(request));
  return jsonOk(publishFlowVersion(services.db, id, input));
});
