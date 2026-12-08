import {
  storyReviewGenerateSchema,
  storyReviewQuerySchema,
} from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, parseSearch, readJsonBody } from '@/lib/server/validation';
import { requireAssistantId } from '@/app/api/memories/workspace/_shared';

export const dynamic = 'force-dynamic';

export const GET = defineRoute(({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const query = parseSearch(storyReviewQuerySchema, new URL(request.url));
  return jsonOk(services.storyLine.reviews.list(assistantId, query));
});

export const POST = defineRoute(async ({ request, services }) => {
  const assistantId = requireAssistantId(request);
  const input = parseBody(storyReviewGenerateSchema, await readJsonBody(request));
  services.assistants.get(assistantId);
  const review = await services.storyLine.generator.generate({
    assistantId,
    weekKey: input.weekKey,
    ...(input.expectedVersion !== undefined
      ? { expectedVersion: input.expectedVersion } : {}),
  });
  services.audit.append({ kind: 'story_review_generated', actor: 'user',
    outcome: `${review.id}:${review.weekKey}:${review.status}` });
  return jsonOk(review, 201);
});
