import { idParamSchema, meetingMemoryConfirmationSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

export const POST = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const input = parseBody(meetingMemoryConfirmationSchema, await readJsonBody(request));
  return jsonOk(await services.meetings.confirmMemoryCandidates(id, input));
});
