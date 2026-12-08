import { reviewIdParamSchema, storyReviewActionSchema } from '@wbfm/shared/schemas';
import { jsonOk } from '@/lib/server/api-response';
import { defineRoute } from '@/lib/server/with-api-handler';
import { parseBody, parseParams, readJsonBody } from '@/lib/server/validation';
import { requireAssistantId } from '@/app/api/memories/workspace/_shared';

export const dynamic = 'force-dynamic';

export const POST = defineRoute(async ({ request, params, services }) => {
  const assistantId = requireAssistantId(request);
  const { reviewId } = parseParams(reviewIdParamSchema, params);
  const input = parseBody(storyReviewActionSchema, await readJsonBody(request));
  const review = services.storyLine.reviews.discard(reviewId, assistantId, input.expectedVersion);
  return jsonOk(review);
});
