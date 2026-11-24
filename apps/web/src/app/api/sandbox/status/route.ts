import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

/** GET /api/sandbox/status：沙箱策略、有效模式与宿主健康状态（v5.2 M5） */
export const GET = defineRoute(({ services }) =>
  jsonOk({
    settings: services.sandbox.settings(),
    status: services.sandbox.status(),
  }),
);
