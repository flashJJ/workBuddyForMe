import {
  idParamSchema,
  workflowVersionCreateSchema,
  type WorkflowVersionCreateInput,
} from '@wbfm/shared/schemas';
import { listFlowVersions, saveFlowVersion } from '@wbfm/core/flow';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** GET /api/flows/:id/versions：版本列表（倒序，含 production 标记） */
export const GET = defineRoute(({ params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  return jsonOk(listFlowVersions(services.db, id));
});

/** POST /api/flows/:id/versions：保存图为新版本（草稿态版本号自增） */
export const POST = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  // 仅做 zod 结构校验；跨节点语义校验由 validate 接口/运行时编译器负责
  const body = parseBody(
    workflowVersionCreateSchema,
    await readJsonBody(request),
  ) as WorkflowVersionCreateInput;
  const version = saveFlowVersion(services.db, id, body);
  return jsonOk(version, 201);
});
