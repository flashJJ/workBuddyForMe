import { ApiError } from '@wbfm/shared/errors';
import { resetSelfProfile, resetPetLifeData } from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { selfResetSchema } from '../_schemas';

export const dynamic = 'force-dynamic';

/** 危险区：重置自我（归档记忆/过期心愿/退役策略，保留审计与档案行） */
export const POST = defineRoute(async ({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const input = parseBody(selfResetSchema, await readJsonBody(request));
  const result = resetSelfProfile(deps, input.selfKey);
  if (!result) throw ApiError.notFound('自我档案', input.selfKey);
  resetPetLifeData(deps, input.selfKey);
  return jsonOk({
    archivedMemories: result.archivedMemories,
    archivedDesires: result.expiredDesires,
    resetNarrative: true,
  });
});
