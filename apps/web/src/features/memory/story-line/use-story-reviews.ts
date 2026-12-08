'use client';

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { StoryReview, StoryReviewPage } from '@wbfm/shared/types';
import { ApiClientError, apiGet, apiPatch, apiPost } from '@/lib/api/client';

export interface ReviewContext {
  assistantId: string;
  weekKey: string;
}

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

export function reviewQueryKey(context: ReviewContext) {
  return ['story-line', 'reviews', context.assistantId, context.weekKey] as const;
}

export function useStoryReviews(assistantId: string, weekKey: string, enabled: boolean) {
  const context = { assistantId, weekKey };
  return useQuery({
    queryKey: reviewQueryKey(context),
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

interface ContextVariables {
  context: ReviewContext;
}

export function useStoryReviewMutations(assistantId: string, weekKey: string) {
  const client = useQueryClient();
  const sourceContext = (): ReviewContext => ({ assistantId, weekKey });
  const invalidateContext = (context: ReviewContext) => client.invalidateQueries({
    queryKey: reviewQueryKey(context),
  });
  const callbacks = <T extends ContextVariables>() => ({
    onSuccess: (_data: unknown, variables: T) => invalidateContext(variables.context),
    onError: (error: unknown, variables: T) => {
      if (error instanceof ApiClientError && error.status === 409) {
        return invalidateContext(variables.context);
      }
      return undefined;
    },
  });

  const generate = useMutation({
    mutationFn: ({ context }: ContextVariables) => apiPost<StoryReview>(
      `/api/story-line/reviews?assistantId=${encodeURIComponent(context.assistantId)}`,
      { weekKey: context.weekKey },
    ),
    ...callbacks<ContextVariables>(),
  });
  const update = useMutation({
    mutationFn: ({ context, reviewId, ...body }: ReviewEdit & ContextVariables) => apiPatch<StoryReview>(
      `/api/story-line/reviews/${encodeURIComponent(reviewId)}?assistantId=${encodeURIComponent(context.assistantId)}`,
      body,
    ),
    ...callbacks<ReviewEdit & ContextVariables>(),
  });
  const action = useMutation({
    mutationFn: ({ context, reviewId, action, expectedVersion }: ContextVariables & {
      reviewId: string; action: 'confirm' | 'discard'; expectedVersion?: number;
    }) => apiPost<StoryReview>(
      `/api/story-line/reviews/${encodeURIComponent(reviewId)}/${action}?assistantId=${encodeURIComponent(context.assistantId)}`,
      { ...(expectedVersion === undefined ? {} : { expectedVersion }) },
    ),
    ...callbacks<ContextVariables & {
      reviewId: string; action: 'confirm' | 'discard'; expectedVersion?: number;
    }>(),
  });

  /** 页面调用时固化上下文；不把当前渲染值留给异步回调读取。 */
  function contextVars() {
    return { context: sourceContext() };
  }
  return {
    generate: { ...generate, mutateAsync: () => generate.mutateAsync(contextVars()) },
    update: {
      ...update,
      mutateAsync: (input: ReviewEdit) => update.mutateAsync({ ...input, ...contextVars() }),
    },
    action: {
      ...action,
      mutateAsync: (input: Omit<Parameters<typeof action.mutateAsync>[0], 'context'>) =>
        action.mutateAsync({ ...input, ...contextVars() }),
    },
  };
}
