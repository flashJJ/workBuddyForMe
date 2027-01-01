import { listEnabledEventScripts } from '@wbfm/core/event';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';

export const dynamic = 'force-dynamic';

/** v2.11：启用中的能力包剧本（客户端短语触发匹配用；只读） */
export const GET = defineRoute(({ services }) => {
  return jsonOk(listEnabledEventScripts(services.db));
});
