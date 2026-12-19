import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

/**
 * POST /api/tasks/stop-all：急停全部活跃运行（任务/chat/flow/外部代理统一 runControl 代际）。
 * desktop 全局热键 Ctrl+Alt+Esc 与界面急停均走此入口；无活跃运行时返回 count=0（幂等）。
 */
export const POST = defineRoute(({ services }) => {
  const count = services.stopAllRuns();
  return jsonOk({ stopped: count });
});
