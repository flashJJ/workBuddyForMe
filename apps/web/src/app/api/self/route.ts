import { ApiError } from '@wbfm/shared/errors';
import {
  getSelfOverview,
  getSelfProfile,
  resolveSelfKey,
  setSelfProfileStatus,
  updateSelfProfile,
} from '@wbfm/core';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, readJsonBody } from '@/lib/server/validation';
import { selfProfilePatchSchema } from './_schemas';

export const dynamic = 'force-dynamic';

/** 面板概览：进入即确保档案存在；不生成自述（由 /awaken 负责） */
export const GET = defineRoute(({ services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  return jsonOk(getSelfOverview(deps));
});

export const PATCH = defineRoute(async ({ request, services }) => {
  const deps = { db: services.db, cipher: services.cipher };
  const input = parseBody(selfProfilePatchSchema, await readJsonBody(request));
  const selfKey = input.selfKey ?? resolveSelfKey(deps);
  if (input.status) {
    if (!setSelfProfileStatus(deps, input.status, { selfKey })) {
      throw ApiError.notFound('自我档案', selfKey);
    }
  }
  const fields = {
    displayName: input.displayName,
    selfReference: input.selfReference,
    origin: input.origin,
    traits: input.traits,
    likes: input.likes,
    dislikes: input.dislikes,
    boundaries: input.boundaries,
  };
  const hasFields = Object.values(fields).some((value) => value !== undefined);
  if (!hasFields) {
    const profile = getSelfProfile(deps, selfKey);
    if (!profile) throw ApiError.notFound('自我档案', selfKey);
    return jsonOk({ profile });
  }
  const profile = updateSelfProfile(deps, selfKey, fields);
  if (!profile) throw ApiError.notFound('自我档案', selfKey);
  return jsonOk({ profile });
});
