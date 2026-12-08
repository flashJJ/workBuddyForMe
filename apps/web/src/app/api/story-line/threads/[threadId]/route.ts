import { threadIdParamSchema, storyThreadUpdateSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

export const PATCH = defineRoute(async ({ request, params, services }) => {
  const { threadId } = parseParams(threadIdParamSchema, params);
  const input = parseBody(storyThreadUpdateSchema, await readJsonBody(request));
  return jsonOk(services.storyLine.threads.update(threadId, input));
});
