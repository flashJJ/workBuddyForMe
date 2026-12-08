import { eventIdParamSchema, storyEventForgetSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

export const POST = defineRoute(async ({ request, params, services }) => {
  const { eventId } = parseParams(eventIdParamSchema, params);
  const input = parseBody(storyEventForgetSchema, await readJsonBody(request));
  return jsonOk(await services.storyLine.governance.forget(eventId, input));
});
