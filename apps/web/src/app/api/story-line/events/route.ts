import { storyEventQuerySchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseSearch } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

export const GET = defineRoute(({ request, services }) => {
  const query = parseSearch(storyEventQuerySchema, new URL(request.url));
  return jsonOk(services.storyLine.query.list(query, { viewer: 'user' }));
});
