import { ApiError } from '@wbfm/shared/errors';
import { createPetProgramService } from '@wbfm/core/pet';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';

export const runtime = 'nodejs';
export const dynamic = 'force-dynamic';

/** DELETE /api/pet/programs/[id] — 删除一个小节目 */
export const DELETE = defineRoute<{ id: string }>(({ params, services }) => {
  const removed = createPetProgramService({ db: services.db }).remove(params.id);
  if (!removed) throw new ApiError('NOT_FOUND', `节目 ${params.id} 不存在`);
  return jsonOk({ ok: true });
});
