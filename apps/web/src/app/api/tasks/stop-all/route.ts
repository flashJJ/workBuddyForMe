import { TASK_CANCEL_SOURCES, type TaskCancelSource } from '@wbfm/shared/schemas';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

/**
 * POST /api/tasks/stop-all：急停全部活跃运行（任务/chat/flow/外部代理统一 runControl 代际）。
 * desktop 全局热键 Ctrl+Alt+Esc 与界面急停均走此入口；可选 body `{ source }` 区分关窗/stage-mutex；
 * 无活跃运行时返回 count=0（幂等）。
 */
export const POST = defineRoute(async ({ request, services }) => {
  let source: TaskCancelSource | undefined;
  try {
    const body = (await request.json()) as { source?: unknown } | null;
    if (
      typeof body?.source === 'string' &&
      (TASK_CANCEL_SOURCES as readonly string[]).includes(body.source)
    ) {
      source = body.source as TaskCancelSource;
    }
  } catch {
    // 无请求体或非 JSON：按默认急停来源处理，保持旧客户端兼容
  }
  const count = services.stopAllRuns(source);
  return jsonOk({ stopped: count });
});
