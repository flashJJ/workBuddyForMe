import { projectCreateSchema } from '@wbfm/shared/schemas';
import { z } from 'zod';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseSearch, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

const listQuerySchema = z.object({
  includeArchived: z.enum(['1', '0', 'true', 'false']).optional(),
});

export const GET = defineRoute(({ request, services }) => {
  const { includeArchived } = parseSearch(listQuerySchema, new URL(request.url));
  return jsonOk(
    services.projects.list({
      includeArchived: includeArchived === '1' || includeArchived === 'true',
    }),
  );
});

export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(projectCreateSchema, await readJsonBody(request));
  return jsonOk(services.projects.create(input), 201);
});
