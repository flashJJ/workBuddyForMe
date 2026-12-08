'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { StoryReview, StoryReviewPage } from '@wbfm/shared/types';
import { ApiClientError, apiGet, apiPatch, apiPost } from '@/lib/api/client';

export function currentWeekKey(now = new Date()): string {
  const date = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const day = date.getDay() || 7;
  date.setDate(date.getDate() - day + 1);
  const year = date.getFullYear();
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const dayOfMonth = String(date.getDate()).padStart(2, '0');
  return `${year}-${month}-${dayOfMonth}`;
}

function base(assistantId: string, weekKey: string): string {
  const params = new URLSearchParams({ assistantId, weekKey, limit: '50' });
  return `/api/story-line/reviews?${params.toString()}`;
}

export function useStoryReviews(assistantId: string, weekKey: string, enabled: boolean) {
  return useQuery({
    queryKey: ['story-line', 'reviews', assistantId, weekKey],
    queryFn: () => apiGet<StoryReviewPage>(base(assistantId, weekKey)),
    enabled: enabled && Boolean(assistantId && weekKey),
  });
}

export interface ReviewEdit {
  reviewId: string;
  title: string;
  content: string;
  expectedVersion: number;
}

export function useStoryReviewMutations(assistantId: string, weekKey: string) {
  const client = useQueryClient();
  const invalidate = () => client.invalidateQueries({
    queryKey: ['story-line', 'reviews', assistantId, weekKey],
  });
  const syncAfterConflict = (error: unknown) => {
    if (error instanceof ApiClientError && error.status === 409) return invalidate();
    return undefined;
  };
  const generate = useMutation({
    mutationFn: () => apiPost<StoryReview>(
      `/api/story-line/reviews?assistantId=${encodeURIComponent(assistantId)}`, { weekKey },
    ),
    onSuccess: invalidate,
    onError: syncAfterConflict,
  });
  const update = useMutation({
    mutationFn: ({ reviewId, ...body }: ReviewEdit) => apiPatch<StoryReview>(
      `/api/story-line/reviews/${encodeURIComponent(reviewId)}?assistantId=${encodeURIComponent(assistantId)}`,
      body,
    ),
    onSuccess: invalidate,
    onError: syncAfterConflict,
  });
  const action = useMutation({
    mutationFn: ({ reviewId, action, expectedVersion }: {
      reviewId: string; action: 'confirm' | 'discard'; expectedVersion?: number;
    }) => apiPost<StoryReview>(
      `/api/story-line/reviews/${encodeURIComponent(reviewId)}/${action}?assistantId=${encodeURIComponent(assistantId)}`,
      { ...(expectedVersion === undefined ? {} : { expectedVersion }) },
    ),
    onSuccess: invalidate,
    onError: syncAfterConflict,
  });
  return { generate, update, action };
}
