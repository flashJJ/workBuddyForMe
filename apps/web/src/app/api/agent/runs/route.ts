import { createAgentRunRequest, listAgentRuns } from '@wbfm/core/agents';
import { agentRunCreateSchema } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseSearch, readJsonBody } from '@/lib/server/validation';
import { z } from 'zod';

export const dynamic = 'force-dynamic';

const listQuerySchema = z.object({ conversationId: z.string().min(1).optional() });

/** GET /api/agent/runs[?conversationId=xxx]：协作运行列表（任务中心「协作任务」区段） */
export const GET = defineRoute(({ request, services }) => {
  const { conversationId } = parseSearch(listQuerySchema, new URL(request.url));
  return jsonOk(listAgentRuns(services.db, { conversationId: conversationId ?? null }));
});

/**
 * POST /api/agent/runs：发起协作（建行 status=running，不立即驱动）。
 * 前端拿到 runId 后开 EventSource 订阅 GET /api/agent/runs/:id/events 启动协作，
 * 生命周期与 /events 请求对齐（断线联动 abort）——同 tasks 路由模式。
 */
export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(agentRunCreateSchema, await readJsonBody(request));
  const run = createAgentRunRequest(
    {
      deps: services.deps,
      conversations: services.conversations,
      assistants: services.assistants,
    },
    input,
  );
  return jsonOk(run, 201);
});
