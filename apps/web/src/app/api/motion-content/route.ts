import { createMotionContentService } from '@wbfm/core/services';
import { readPetEndpoints } from '@wbfm/core/pet';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { getServices } from '@/lib/server/container';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

const getMotionContent = defineRoute(({ services }) =>
  jsonOk(createMotionContentService({ db: services.db }).get()),
);

/**
 * GET /api/motion-content — 默认内容 + 已启用 motion-pack 的会话级快照。
 * v5.7：OBS query token 命中时跳过应用内 token；其余走 defineRoute 校验。
 */
export async function GET(request: Request): Promise<Response> {
  const token = new URL(request.url).searchParams.get('token');
  if (token) {
    const obs = readPetEndpoints().obs;
    if (obs.enabled && obs.token === token) {
      const services = getServices();
      return jsonOk(createMotionContentService({ db: services.db }).get());
    }
  }
  return getMotionContent(request);
}
