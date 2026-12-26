import { idParamSchema, projectAssignHistorySchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

/** v7.41：未分组工作会话候选统计（按助手分布，用于批量归入确认弹窗） */
export const GET = defineRoute(({ params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  return jsonOk(services.projects.historyCandidates(id));
});

/** v7.41：显式批量归入历史会话（仅未分组、未归档工作会话，不覆盖已归属） */
export const POST = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const input = parseBody(projectAssignHistorySchema, await readJsonBody(request));
  return jsonOk(services.projects.assignHistory(id, input));
});
