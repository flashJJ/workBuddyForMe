import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';

export const dynamic = 'force-dynamic';

/**
 * v5.13 她的共同里程碑：
 * GET 先懒评估当前形象（协作次数当天变化可实时达成；日类自然日跨天即达成），
 * 再返回全部达成记录（正序）。客户端据此驱动纪念演出与面板展示。
 */
export const GET = defineRoute(({ services }) => {
  services.relationshipMilestones.evaluate();
  return jsonOk(services.relationshipMilestones.list());
});
