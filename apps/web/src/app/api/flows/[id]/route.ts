import { idParamSchema, workflowUpdateSchema } from '@wbfm/shared/schemas';
import { getWorkflowDetail, removeWorkflow, updateWorkflowMeta } from '@wbfm/core/flow';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** GET /api/flows/:id：工作流详情 + 当前版本图（无版本时 graph 为 null） */
export const GET = defineRoute(({ params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  return jsonOk(getWorkflowDetail(services.db, id));
});

/** PATCH /api/flows/:id：更新元信息（改名/描述/图标/配色） */
export const PATCH = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const body = parseBody(workflowUpdateSchema, await readJsonBody(request));
  return jsonOk(updateWorkflowMeta(services.db, id, body));
});

/** DELETE /api/flows/:id：级联删除版本/运行/节点执行与触发器 */
export const DELETE = defineRoute(({ params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const result = removeWorkflow(services.db, id);
  // v4.25：触发器随流程级联删除，立即释放文件监听句柄
  services.flowTriggers.watcher.reconcile();
  return jsonOk(result);
});
