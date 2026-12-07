import { idParamSchema, meetingMemoryGrantUpdateSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

export const GET = defineRoute(({ params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  return jsonOk({
    sources: services.meetings.getMemorySources(id),
    grants: services.meetings.getMemoryGrants(id),
  });
});

export const PUT = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const input = parseBody(meetingMemoryGrantUpdateSchema, await readJsonBody(request));
  services.meetings.updateMemoryGrants(id, input.assistantIds);
  return jsonOk({ id, assistantIds: [...new Set(input.assistantIds)].sort() });
});
