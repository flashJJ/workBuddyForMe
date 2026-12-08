import { storyThreadCreateSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

export const GET = defineRoute(({ request, services }) => {
  const status = new URL(request.url).searchParams.get('status');
  if (status !== null && status !== 'open' && status !== 'closed') {
    return jsonOk({ items: [] }, 422);
  }
  return jsonOk(services.storyLine.threads.list(status ?? undefined));
});

export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(storyThreadCreateSchema, await readJsonBody(request));
  return jsonOk(services.storyLine.threads.create(input), 201);
});
