import { claimSelfExpression } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

/**
 * v5.8 桌宠自发表达领取：
 * 服务端统一校验开关、冷却（20 分钟）、每日额度（6 次）与强度（≥0.6）。
 * 返回 `{ desire: null }` 时前端保持安静，不重试到下一个周期。
 */
export const POST = defineRoute(async ({ services }) => {
  const desire = claimSelfExpression({ db: services.db, cipher: services.cipher });
  return jsonOk({ desire });
});
