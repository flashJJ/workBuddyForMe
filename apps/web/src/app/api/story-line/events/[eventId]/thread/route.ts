import { idParamSchema, storyThreadEventSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

export const PUT = defineRoute(async ({ request, params, services }) => {
  const { id } = parseParams(idParamSchema, params);
  const input = parseBody(storyThreadEventSchema, await readJsonBody(request));
  const event = services.storyLine.threads.setEventThread(id, input);
  return jsonOk(event);
});
