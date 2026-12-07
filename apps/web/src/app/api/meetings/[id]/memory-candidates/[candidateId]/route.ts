import { z } from 'zod';
import {
  idParamSchema,
  meetingMemoryCandidateDiscardSchema,
  meetingMemoryCandidateEditSchema,
} from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { ApiError } from '@wbfm/shared/errors';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

const candidateParams = z.object({ id: idParamSchema.shape.id, candidateId: z.string().min(1).max(120) });

export const PATCH = defineRoute(async ({ request, params, services }) => {
  const { id, candidateId } = parseParams(candidateParams, params);
  const input = parseBody(meetingMemoryCandidateEditSchema, await readJsonBody(request));
  try {
    return jsonOk(services.meetings.editMemoryCandidate(id, candidateId, input));
  } catch (error) {
    if (error instanceof Error && error.message.includes('version conflict')) {
      throw ApiError.conflict('候选已被其他标签页修改，请刷新后重试');
    }
    throw error;
  }
});

export const DELETE = defineRoute(async ({ request, params, services }) => {
  const { id, candidateId } = parseParams(candidateParams, params);
  const input = parseBody(meetingMemoryCandidateDiscardSchema, await readJsonBody(request));
  return jsonOk(services.meetings.discardMemoryCandidate(id, candidateId, input.editVersion));
});
