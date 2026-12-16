import { ApiError } from '@wbfm/shared/errors';
import { petPublicPerformanceCommandSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { getServices } from '@/lib/server/container';
import { defineRoute } from '@/lib/server/with-api-handler';
import { createPetPerformanceBridge } from '@/features/pet/capabilities';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/pet/perform — 导演台试演（本地 token 守卫）。
 * 回执与对话工具/MCP 完全同形；门控与预算仍由桌宠窗执行器单点判定。
 */
export const POST = defineRoute(async ({ request }) => {
  const command = parseBody(petPublicPerformanceCommandSchema, await readJsonBody(request));
  try {
    const receipt = await createPetPerformanceBridge({ motions: getServices().motions }).perform(command);
    return jsonOk({ receipt });
  } catch (error) {
    const message = error instanceof Error ? error.message : '桌宠表演失败';
    throw new ApiError('SERVICE_UNAVAILABLE', message);
  }
});
