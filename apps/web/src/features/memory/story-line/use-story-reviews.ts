'use client';

import {
  useMutation,
  useQuery,
  useQueryClient,
  type MutateOptions,
  type UseMutationResult,
} from '@tanstack/react-query';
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

function withoutStaleBody(review: StoryReview): StoryReview {
  return ['draft', 'confirmed'].includes(review.status)
    ? review
    : { ...review, title: '', content: '' };
}

/** 迟到的旧 GET 不得用低版本快照覆盖失效/编辑后的新状态。 */
export function mergeReviewPage(
  previous: StoryReviewPage | undefined,
  next: StoryReviewPage,
): StoryReviewPage {
  if (!previous) return { ...next, items: next.items.map(withoutStaleBody) };
  const latest = new Map(previous.items.map((review) => [review.id, review]));
  const items = next.items.map((incoming) => {
    const current = latest.get(incoming.id);
    const staleInvalidation = current?.status === 'invalidated'
      && incoming.status !== 'invalidated' && current.version >= incoming.version;
    if (!current || (current.version <= incoming.version && !staleInvalidation)) {
      return withoutStaleBody(incoming);
    }
    return current;
  });
  return { ...next, items };
}

export function invalidatedReviewFromError(error: unknown): StoryReview | null {
  if (!(error instanceof ApiClientError) || error.code !== 'STORY_REVIEW_SOURCE_INVALID') {
    return null;
  }
  const details = error.details as { review?: StoryReview } | undefined;
  const review = details?.review;
  if (!review || review.status !== 'invalidated' || review.title || review.content) return null;
  return review;
}

export function useStoryReviews(assistantId: string, weekKey: string, enabled: boolean) {
  const context = { assistantId, weekKey };
  return useQuery<StoryReviewPage, Error>({
    queryKey: reviewQueryKey(context),
    queryFn: ({ signal }) => apiGet<StoryReviewPage>(base(assistantId, weekKey), { signal }),
    enabled: enabled && Boolean(assistantId && weekKey),
    structuralSharing: (previous, next) => mergeReviewPage(
      previous as StoryReviewPage | undefined, next as StoryReviewPage,
    ),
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

type PublicVariables<TVars extends ContextVariables> = Omit<TVars, 'context'>;
type PublicOptions<TVars extends ContextVariables> =
  MutateOptions<StoryReview, unknown, PublicVariables<TVars>>;
type MutationRest<TVars extends ContextVariables> = PublicVariables<TVars> extends Record<string, never>
  ? [variables?: PublicVariables<TVars>, options?: PublicOptions<TVars>]
  : [variables: PublicVariables<TVars>, options?: PublicOptions<TVars>];

function toPublicVariables<TVars extends ContextVariables>(
  variables: TVars,
): PublicVariables<TVars> {
  const { context, ...rest } = variables;
  void context;
  return rest;
}

function publicOptions<TVars extends ContextVariables>(
  options: PublicOptions<TVars> | undefined,
): MutateOptions<StoryReview, unknown, TVars> | undefined {
  if (!options) return undefined;
  return {
    onSuccess: options.onSuccess ? (data, variables, result, mutationContext) =>
      options.onSuccess?.(data, toPublicVariables(variables), result, mutationContext) : undefined,
    onError: options.onError ? (error, variables, result, mutationContext) =>
      options.onError?.(error, toPublicVariables(variables), result, mutationContext) : undefined,
    onSettled: options.onSettled ? (data, error, variables, result, mutationContext) =>
      options.onSettled?.(data, error, toPublicVariables(variables), result, mutationContext) : undefined,
  };
}

export function useStoryReviewMutations(assistantId: string, weekKey: string) {
  const client = useQueryClient();
  const sourceContext = (): ReviewContext => ({ assistantId, weekKey });
  const queryKey = (context: ReviewContext) => reviewQueryKey(context);

  function applySnapshot(context: ReviewContext, review: StoryReview): void {
    const key = queryKey(context);
    if (!client.getQueryData<StoryReviewPage>(key)) return;
    client.setQueryData<StoryReviewPage>(key, (previous) => {
      if (!previous) return previous;
      const items = [...previous.items];
      const index = items.findIndex((item) => item.id === review.id);
      if (index < 0) items.unshift(review);
      else if (items[index]!.version <= review.version) items[index] = review;
      return { ...previous, items };
    });
  }

  function invalidateContext(context: ReviewContext) {
    return client.invalidateQueries({ queryKey: queryKey(context) });
  }

  const callbacks = <TVars extends ContextVariables>() => ({
    onSuccess: (review: StoryReview, variables: TVars) => {
      applySnapshot(variables.context, review);
      return invalidateContext(variables.context);
    },
    onError: (error: unknown, variables: TVars) => {
      if (!(error instanceof ApiClientError) || error.status !== 409) return undefined;
      const invalidated = invalidatedReviewFromError(error);
      if (invalidated) applySnapshot(variables.context, invalidated);
      return invalidateContext(variables.context);
    },
  });

  const generate = useMutation({
    mutationFn: ({ context }: ContextVariables) => apiPost<StoryReview>(
      `/api/story-line/reviews?assistantId=${encodeURIComponent(context.assistantId)}`,
      { weekKey: context.weekKey },
    ),
    ...callbacks<ContextVariables>(),
  });
  type UpdateVariables = ReviewEdit & ContextVariables;
  const update = useMutation({
    mutationFn: ({ context, reviewId, ...body }: UpdateVariables) => apiPatch<StoryReview>(
      `/api/story-line/reviews/${encodeURIComponent(reviewId)}?assistantId=${encodeURIComponent(context.assistantId)}`,
      body,
    ),
    ...callbacks<UpdateVariables>(),
  });
  type ActionVariables = ContextVariables & {
    reviewId: string; action: 'confirm' | 'discard'; expectedVersion?: number;
  };
  const action = useMutation({
    mutationFn: ({ context, reviewId, action, expectedVersion }: ActionVariables) => apiPost<StoryReview>(
      `/api/story-line/reviews/${encodeURIComponent(reviewId)}/${action}?assistantId=${encodeURIComponent(context.assistantId)}`,
      { ...(expectedVersion === undefined ? {} : { expectedVersion }) },
    ),
    ...callbacks<ActionVariables>(),
  });

  /** 调用方只提供业务参数；请求上下文由发起 mutation 时的页面快照固化。 */
  function wrap<TVars extends ContextVariables>(mutation: UseMutationResult<StoryReview, unknown, TVars>) {
    function mutate(...rest: MutationRest<TVars>): void {
      const [input, options] = rest;
      const variables = { ...(input ?? {}), context: sourceContext() } as TVars;
      mutation.mutate(variables, publicOptions(options));
    }
    function mutateAsync(...rest: MutationRest<TVars>): Promise<StoryReview> {
      const [input, options] = rest;
      const variables = { ...(input ?? {}), context: sourceContext() } as TVars;
      return mutation.mutateAsync(variables, publicOptions(options));
    }
    const variables = mutation.variables ? toPublicVariables(mutation.variables) : undefined;
    return { ...mutation, variables, mutate, mutateAsync };
  }

  return { generate: wrap(generate), update: wrap(update), action: wrap(action) };
}
