import { z } from 'zod';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { getCapabilityCenter } from '@/lib/server/capability-center';

export const dynamic = 'force-dynamic';

const repairSchema = z
  .object({
    capabilityId: z.string().trim().min(1).max(64),
    action: z.string().trim().min(1).max(64),
    params: z.record(z.unknown()).optional(),
  })
  .strict();

/** 一键修复（校验动作属于能力清单；client 动作返回 clientAction 由前端执行） */
export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(repairSchema, await readJsonBody(request));
  const service = getCapabilityCenter(services);
  const result = await service.repair(input);
  const readiness = await service.getReadiness();
  return jsonOk({ result, readiness });
});
