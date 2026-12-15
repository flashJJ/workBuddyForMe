import { ApiError } from '@wbfm/shared/errors';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { getServices } from '@/lib/server/container';
import { createPetPerformanceBridge } from '@/features/pet/capabilities';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/**
 * POST /api/pet/stop — 停止当前表演（导演台「停止」）。
 * 没有进行中的指令时是幂等空操作；桌宠未开由控制通道回 503。
 */
export const POST = defineRoute(async () => {
  try {
    await createPetPerformanceBridge({ motions: getServices().motions }).stop?.();
    return jsonOk({ ok: true });
  } catch (error) {
    const message = error instanceof Error ? error.message : '桌宠未连接';
    throw new ApiError('SERVICE_UNAVAILABLE', message);
  }
});
