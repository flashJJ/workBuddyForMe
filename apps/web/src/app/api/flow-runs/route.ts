import { z } from 'zod';
import { FLOW_RUN_STATUSES, FLOW_TRIGGERS } from '@wbfm/shared/types';
import { type FlowRunStatus, type FlowTrigger } from '@wbfm/shared/types';
import { listFlowRunSummaries } from '@wbfm/core/flow';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

const listSchema = z.object({
  trigger: z.enum(FLOW_TRIGGERS).optional(),
  status: z.enum(FLOW_RUN_STATUSES).optional(),
  workflowId: z.string().trim().min(1).optional(),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

/**
 * GET /api/flow-runs：运行记录中心（v0.9 M4）。
 * 支持 trigger/status/workflowId 过滤；附带工作流名与「可从失败节点重放」的节点候选。
 */
export const GET = defineRoute(({ request, services }) => {
  const url = new URL(request.url);
  const filter = listSchema.parse({
    trigger: url.searchParams.get('trigger') || undefined,
    status: url.searchParams.get('status') || undefined,
    workflowId: url.searchParams.get('workflowId') || undefined,
    limit: url.searchParams.get('limit') || undefined,
  });

  const items = listFlowRunSummaries(services.db, {
    trigger: filter.trigger as FlowTrigger | undefined,
    status: filter.status as FlowRunStatus | undefined,
    workflowId: filter.workflowId,
    limit: filter.limit,
  });
  return jsonOk({ runs: items });
});
