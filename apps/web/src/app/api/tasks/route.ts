import { taskCreateSchema } from '@wbfm/shared/schemas';
import { resolveWorkspacePath } from '@wbfm/core/governance';
import { createTaskRunFromRequest, listTaskRuns } from '@wbfm/core/services';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseSearch, readJsonBody } from '@/lib/server/validation';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const listQuerySchema = z.object({ conversationId: z.string().min(1).optional() });

/** GET /api/tasks[?conversationId=xxx]：列出任务运行（按创建时间倒序）。
 * 不传 conversationId 时返回跨会话总览（任务面板首页用）。 */
export const GET = defineRoute(({ request, services }) => {
  const { conversationId } = parseSearch(listQuerySchema, new URL(request.url));
  return jsonOk(listTaskRuns(services.db, conversationId));
});

/**
 * POST /api/tasks：创建任务运行（status=queued），不立即启动循环。
 * 前端拿到 runId 后开 EventSource 订阅 GET /api/tasks/:id/events 触发循环。
 * 不在 POST 内启动的原因：SSE 流断开（页面关闭）应能联动停止任务，
 * 让循环生命周期与 /events 请求生命周期对齐。
 */
export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(taskCreateSchema, await readJsonBody(request));
  const workspacePath = input.workspacePath ? resolveWorkspacePath(input.workspacePath) : null;
  const run = createTaskRunFromRequest(
    {
      db: services.db,
      conversations: services.conversations,
      assistants: services.assistants,
      settings: services.settings,
    },
    input,
    workspacePath,
  );
  return jsonOk(run, 201);
});
