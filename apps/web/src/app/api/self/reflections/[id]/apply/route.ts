import { ApiError } from '@wbfm/shared/errors';
import {
  applyPendingReflection,
  getSelfProfile,
  getSelfReflection,
  restoreNarrative,
} from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseParams } from '@/lib/server/validation';
import { selfIdParamSchema } from '../../../_schemas';

export const dynamic = 'force-dynamic';

/**
 * 应用 / 回滚一个叙事版本：
 * - pending：确认生效（版本至少前进一版）；
 * - applied：回滚到该版本（新增 corrective 记录，不改历史行）；
 * - rejected：不可再应用。
 */
export const POST = defineRoute<{ id: string }>(({ params, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const { id } = parseParams(selfIdParamSchema, params);
  const existing = getSelfReflection(deps, id);
  if (!existing) throw ApiError.notFound('反思记录', id);
  if (existing.status === 'rejected') throw ApiError.conflict('该版本已被拒绝，不能应用');

  const reflection =
    existing.status === 'pending'
      ? applyPendingReflection(deps, id)
      : restoreNarrative(deps, existing.selfKey, id);
  if (!reflection) throw ApiError.conflict('当前没有可应用的叙事版本');
  return jsonOk({ reflection, profile: getSelfProfile(deps, existing.selfKey) });
});
