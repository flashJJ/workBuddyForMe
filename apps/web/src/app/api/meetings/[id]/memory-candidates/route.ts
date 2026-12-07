import { idParamSchema, meetingMemoryGenerateSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

export const GET = defineRoute(({ params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  return jsonOk(services.meetings.getMemoryCandidates(id));
});

export const POST = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const input = parseBody(meetingMemoryGenerateSchema, await readJsonBody(request));
  const view = await services.meetings.generateMemoryCandidates(id, input.force);
  return jsonOk(view);
});
