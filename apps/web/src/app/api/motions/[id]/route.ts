import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { ApiError } from '@wbfm/shared/errors';
import { motionReviewUpdateSchema } from '@wbfm/shared/schemas';
import { parseBody, readJsonBody } from '@/lib/server/validation';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

type Params = { id: string };

/** GET /api/motions/:id — 单条详情 */
export const GET = defineRoute<Params>(({ services, params }) => {
  const motion = services.motions.get(params.id);
  if (!motion) throw ApiError.notFound('待机动作', params.id);
  return jsonOk({ motion });
});

/** PATCH /api/motions/:id — 本地受控评审元数据增量；不负责审批、加载或播放。 */
export const PATCH = defineRoute<Params>(async ({ request, params, services }) => {
  const body = await readJsonBody(request);
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw ApiError.validation('请求体必须是普通 JSON 对象');
  }
  const input = parseBody(motionReviewUpdateSchema, body);
  const { expectedUpdatedAt, ...patch } = input;
  const motion = services.motions.updatePerformance(params.id, patch, expectedUpdatedAt);
  return jsonOk({ motion });
});

/** DELETE /api/motions/:id — 删除并回收文件 */
export const DELETE = defineRoute<Params>(({ services, params }) => {
  services.motions.delete(params.id);
  return jsonOk({ deleted: true });
});
