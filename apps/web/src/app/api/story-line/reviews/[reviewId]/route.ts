import { reviewIdParamSchema, storyReviewUpdateSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';
import { requireAssistantId } from '@/app/api/memories/workspace/_shared';

export const dynamic = 'force-dynamic';

export const GET = defineRoute(({ request, params, services }) => {
  const assistantId = requireAssistantId(request);
  const { reviewId } = parseParams(reviewIdParamSchema, params);
  return jsonOk(services.storyLine.reviews.get(reviewId, assistantId));
});

export const PATCH = defineRoute(async ({ request, params, services }) => {
  const assistantId = requireAssistantId(request);
  const { reviewId } = parseParams(reviewIdParamSchema, params);
  const input = parseBody(storyReviewUpdateSchema, await readJsonBody(request));
  return jsonOk(services.storyLine.reviews.update(reviewId, assistantId, input));
});
