import { ApiError } from '@wbfm/shared/errors';
import { awakenSelf, resolveSelfChatTarget } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

/**
 * 首次自述（「觉醒」）：每个形象只发生一次。
 * 有可用模型时生成，否则（或生成失败）走模板兜底，不阻断启用。
 */
export const POST = defineRoute(async ({ services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const result = await awakenSelf(deps, { target: resolveSelfChatTarget(deps) });
  if (!result) throw ApiError.conflict('自我记忆已关闭，未生成自述');
  return jsonOk(result);
});
