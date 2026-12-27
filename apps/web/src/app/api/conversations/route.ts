import { conversationCreateSchema } from '@wbfm/shared/schemas';
import { z } from 'zod';
import { defineRoute } from '@/lib/server/with-api-handler';
import { jsonOk } from '@/lib/server/api-response';
import { parseBody, parseSearch, readJsonBody } from '@/lib/server/validation';

export const dynamic = 'force-dynamic';

const listQuerySchema = z.object({
  assistantId: z.string().min(1).optional(),
  kind: z.enum(['work', 'pet', 'ops']).optional(),
  /** UUID 或 none（仅未分组）；省略=全部 */
  projectId: z.string().trim().min(1).optional(),
  q: z.string().trim().max(120).optional(),
  includeArchived: z.enum(['1', '0', 'true', 'false']).optional(),
  limit: z.coerce.number().int().min(1).max(200).optional(),
  offset: z.coerce.number().int().min(0).optional(),
});

const NEW_FILTER_KEYS = ['projectId', 'q', 'includeArchived', 'limit', 'offset'];

export const GET = defineRoute(({ request, services }) => {
  const url = new URL(request.url);
  const query = parseSearch(listQuerySchema, url);
  // 不带 v7.40 新参数时保留旧调用与旧排序，避免影响既有调用方
  const hasNewFilters = NEW_FILTER_KEYS.some((key) => url.searchParams.has(key));
  if (!hasNewFilters) {
    return jsonOk(services.conversations.list(query.assistantId, undefined, query.kind));
  }
  const projectId =
    query.projectId === undefined ? undefined : query.projectId === 'none' ? null : query.projectId;
  return jsonOk(
    services.conversations.listQuery({
      assistantId: query.assistantId,
      kind: query.kind,
      projectId,
      q: query.q,
      includeArchived: query.includeArchived === '1' || query.includeArchived === 'true',
      limit: query.limit,
      offset: query.offset,
    }),
  );
});

export const POST = defineRoute(async ({ request, services }) => {
  const input = parseBody(conversationCreateSchema, await readJsonBody(request));
  return jsonOk(
    services.conversations.create(
      input.assistantId,
      input.title,
      input.kind ?? 'work',
      input.projectId ?? null,
    ),
    201,
  );
});
