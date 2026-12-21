import type { ClientReadinessSignals } from '@wbfm/core/capability-center';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { getCapabilityCenter } from '@/lib/server/capability-center';

export const dynamic = 'force-dynamic';

/**
 * v7.14：能力就绪与修复建议（唯一计算入口）。
 * 前端按运行环境传 desktop=1/0 与可选 petWindow=1/0（未知则不传，服务端不催促）。
 */
export const GET = defineRoute(async ({ request, services }) => {
  const url = new URL(request.url);
  const desktop = url.searchParams.get('desktop');
  const petWindow = url.searchParams.get('petWindow');
  const clientSignals: ClientReadinessSignals = {
    desktopBridge: desktop === null ? true : desktop !== '0',
    ...(petWindow === null ? {} : { petWindowOpen: petWindow !== '0' }),
  };
  const readiness = await getCapabilityCenter(services).getReadiness({ clientSignals });
  return jsonOk(readiness);
});
