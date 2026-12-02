import { conversationCreateSchema } from '@wbfm/shared/schemas';
import { z } from 'zod';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseSearch, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

const listQuerySchema = z.object({
  assistantId: z.string().min(1).optional(),
  kind: z.enum(['work', 'pet']).optional(),
});

export const GET = defineRoute(({ request, services }) => {
  const { assistantId, kind } = parseSearch(listQuerySchema, new URL(request.url));
  return jsonOk(services.conversations.list(assistantId, undefined, kind));
});

export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(conversationCreateSchema, await readJsonBody(request));
  return jsonOk(
    services.conversations.create(input.assistantId, input.title, input.kind ?? 'work'),
    201,
  );
});
